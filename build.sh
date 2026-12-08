#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_DIR="$REPO_DIR/packages/cli"
BIN_DIR="${OPENCODE_BIN_DIR:-$HOME/.local/bin}"
BASE_VERSION="$(bun -e 'const pkg = await Bun.file(process.argv[1]).json(); console.log(pkg.version)' "$REPO_DIR/package.json")"

export OPENCODE_CHANNEL="${OPENCODE_CHANNEL:-alyxandraio-fork}"
export OPENCODE_VERSION="${OPENCODE_VERSION:-${BASE_VERSION}-alyxandraio-fork}"

WITH_WEB_UI=0
EXTRA_ARGS=()
for arg in "$@"; do
  if [ "$arg" = "--with-web-ui" ]; then
    WITH_WEB_UI=1
  else
    EXTRA_ARGS+=("$arg")
  fi
done

BUILD_ARGS=(--single --skip-install)
if [ "$WITH_WEB_UI" -eq 0 ]; then
  BUILD_ARGS+=(--skip-web-ui)
fi
if [ "${#EXTRA_ARGS[@]}" -gt 0 ]; then
  BUILD_ARGS+=("${EXTRA_ARGS[@]}")
fi

cd "$CLI_DIR"
bun run script/build.ts "${BUILD_ARGS[@]}"

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
case "$(uname -m)" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64|amd64) ARCH="x64" ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

BINARY="$CLI_DIR/dist/cli-${OS}-${ARCH}/bin/opencode"
if [ ! -x "$BINARY" ]; then
  echo "Expected built binary not found at $BINARY" >&2
  exit 1
fi

mkdir -p "$BIN_DIR"
ln -sf "$BINARY" "$BIN_DIR/opencode"

STATUS="$("$BIN_DIR/opencode" service status 2>/dev/null || true)"
if [ -n "$STATUS" ] && [ "$STATUS" != "stopped" ]; then
  "$BIN_DIR/opencode" service restart
fi

echo "Installed: $BIN_DIR/opencode -> $BINARY"
"$BIN_DIR/opencode" --version
