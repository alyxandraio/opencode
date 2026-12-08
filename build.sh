#!/usr/bin/env bash
# Builds this checkout and installs it as `opencode`.
#
#   ./build.sh                 build and install
#   ./build.sh --install-deps  run `bun install` first (do this after merging upstream)
#   ./build.sh --with-web-ui   also embed the web UI
#
# The binary is built in a temporary directory and copied to $OPENCODE_INSTALL_DIR/bin (default /opt/opencode/bin),
# replacing the old one in a single rename. $OPENCODE_BIN_DIR/opencode (default ~/.local/bin/opencode) links to it.
# Nothing in the repo is linked, so a failed build, a plain `bun run build`, or `git clean` never touches the
# installed binary. Creating /opt/opencode the first time asks for sudo.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_DIR="$REPO_DIR/packages/cli"
INSTALL_DIR="${OPENCODE_INSTALL_DIR:-/opt/opencode}"
LINK_DIR="${OPENCODE_BIN_DIR:-$HOME/.local/bin}"

if ! command -v bun >/dev/null 2>&1; then
  echo "bun is required but was not found on PATH (install it from https://bun.sh)" >&2
  exit 1
fi

WITH_WEB_UI=0
INSTALL_DEPS=0
EXTRA_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --with-web-ui) WITH_WEB_UI=1 ;;
    --install-deps) INSTALL_DEPS=1 ;;
    --outdir=*)
      echo "build.sh builds into a temporary directory; --outdir is not supported" >&2
      exit 1
      ;;
    *) EXTRA_ARGS+=("$arg") ;;
  esac
done

if [ "$INSTALL_DEPS" -eq 1 ]; then
  (cd "$REPO_DIR" && bun install)
fi

BASE_VERSION="$(bun -e 'const pkg = await Bun.file(process.argv[1]).json(); console.log(pkg.version)' "$REPO_DIR/package.json")"
export OPENCODE_CHANNEL="${OPENCODE_CHANNEL:-alyxandraio-fork}"
export OPENCODE_VERSION="${OPENCODE_VERSION:-${BASE_VERSION}-alyxandraio-fork}"

BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/opencode-build.XXXXXX")"
trap 'rm -rf "$BUILD_DIR"' EXIT

BUILD_ARGS=(--single --skip-install "--outdir=$BUILD_DIR")
if [ "$WITH_WEB_UI" -eq 0 ]; then
  BUILD_ARGS+=(--skip-web-ui)
fi
if [ "${#EXTRA_ARGS[@]}" -gt 0 ]; then
  BUILD_ARGS+=("${EXTRA_ARGS[@]}")
fi

(cd "$CLI_DIR" && bun run script/build.ts "${BUILD_ARGS[@]}")

BUILT=""
for candidate in "$BUILD_DIR"/cli-*/bin/opencode; do
  if [ -n "$BUILT" ]; then
    echo "Expected one built binary in $BUILD_DIR, found several" >&2
    exit 1
  fi
  BUILT="$candidate"
done
if [ -z "$BUILT" ] || [ ! -x "$BUILT" ]; then
  echo "No built binary found in $BUILD_DIR" >&2
  exit 1
fi
# Never replace a working install with a binary that does not start.
"$BUILT" --version >/dev/null

if [ ! -d "$INSTALL_DIR" ] || [ ! -w "$INSTALL_DIR" ]; then
  echo "Creating $INSTALL_DIR (owned by $(id -un)); this needs sudo once."
  sudo mkdir -p "$INSTALL_DIR"
  sudo chown "$(id -un):$(id -gn)" "$INSTALL_DIR"
fi
mkdir -p "$INSTALL_DIR/bin"
STAGED="$INSTALL_DIR/bin/.opencode.$$"
install -m 0755 "$BUILT" "$STAGED"
# A rename on the same filesystem: running processes keep the old binary until they restart.
mv -f "$STAGED" "$INSTALL_DIR/bin/opencode"
install -m 0644 "$(dirname "$(dirname "$BUILT")")/package.json" "$INSTALL_DIR/package.json"

mkdir -p "$LINK_DIR"
ln -sfn "$INSTALL_DIR/bin/opencode" "$LINK_DIR/opencode"

STATUS="$("$INSTALL_DIR/bin/opencode" service status 2>/dev/null || true)"
if [ -n "$STATUS" ] && [ "$STATUS" != "stopped" ]; then
  "$INSTALL_DIR/bin/opencode" service restart
fi

echo "Installed: $INSTALL_DIR/bin/opencode (linked from $LINK_DIR/opencode)"
"$INSTALL_DIR/bin/opencode" --version
