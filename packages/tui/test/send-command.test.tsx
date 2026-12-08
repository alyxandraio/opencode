import { expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect, FileSystem } from "effect"
import { Global } from "@opencode/util/global"
import { createEventStream, createFetch, directory, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"

test("/send calls the session send endpoint with the selection, works with dismissed autocomplete, and toasts errors", async () => {
  await using state = await tmpdir()
  const setup = await createTestRenderer({ width: 100, height: 30, kittyKeyboard: true })
  await setup.renderer.setupTerminal()
  setup.renderer.start()
  const ready = Promise.withResolvers<void>()
  const events = createEventStream()
  const mutations: string[] = []
  const sessionID = "ses_send"
  const location = { directory, project: { id: "project", directory, canonical: directory } }
  let failSend = false
  const sendCalls = { count: 0 }
  const firstSend = Promise.withResolvers<void>()
  const secondSend = Promise.withResolvers<void>()
  const sendBodies: unknown[] = []
  const calls = createFetch(async (url, request) => {
    if (url.pathname === `/api/session/${sessionID}`)
      return json({
        data: {
          id: sessionID,
          projectID: "project",
          title: "Send fixture",
          model: { providerID: "demo", id: "model" },
          location: { directory },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          time: { created: 0, updated: 0 },
        },
      })
    if (url.pathname === `/api/session/${sessionID}/message`) return json({ data: [], cursor: {} })
    if (url.pathname === `/api/session/${sessionID}/inbox` || url.pathname === `/api/session/${sessionID}/permission`)
      return json({ data: [] })
    if (url.pathname === "/api/agent")
      return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
    if (url.pathname === "/api/provider") return json({ location, data: [{ id: "demo", name: "Demo" }] })
    if (url.pathname === "/api/model")
      return json({ location, data: [{ id: "model", providerID: "demo", name: "Demo Model", variants: [] }] })
    if (url.pathname === `/api/session/${sessionID}/agent`) {
      mutations.push("agent")
      return new Response(null, { status: 204 })
    }
    if (url.pathname === `/api/session/${sessionID}/model`) {
      mutations.push("model")
      return new Response(null, { status: 204 })
    }
    if (url.pathname === `/api/session/${sessionID}/prompt`) {
      mutations.push("prompt")
      return json({ data: {} })
    }
    if (url.pathname === `/api/session/${sessionID}/send`) {
      mutations.push("send")
      sendBodies.push(await request.json())
      sendCalls.count += 1
      if (sendCalls.count === 1) firstSend.resolve()
      if (sendCalls.count === 2) secondSend.resolve()
      if (failSend) return json({ _tag: "InvalidRequestError", message: "Nothing to send yet" }, { status: 400 })
      return new Response(null, { status: 204 })
    }
    return undefined
  }, events)
  const server = Bun.serve({ port: 0, fetch: (request) => calls.fetch(request) })
  const { run } = await import("../src/app")
  const task = Effect.runPromise(
    run({
      app: { name: "test", version: "test", channel: "test" },
      server: { endpoint: { url: server.url.toString() } },
      config: {
        get: async () => ({
          animations: false,
          experimental: { "new-designs": false },
          theme: { name: "opencode-classic" },
        }),
        update: async () => ({}),
      },
      packages: { prepare: async () => ({ directory: "" }) },
      terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
      args: { sessionID },
      log: () => {},
    }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
  )
  try {
    await ready.promise
    await setup.waitForFrame((frame) => frame.includes("Demo Model"))

    await setup.mockInput.typeText("/send")
    setup.mockInput.pressEnter()
    await firstSend.promise
    await setup.renderOnce()
    // The agent and model travel with /send, so the server applies them only if it accepts the send.
    expect(mutations).toEqual(["send"])
    expect(sendBodies).toEqual([{ agent: "build", model: { providerID: "demo", id: "model" } }])
    expect(setup.captureCharFrame()).not.toContain("/send")

    // Dismissing autocomplete before Enter must still invoke /send instead of submitting "/send" as a prompt.
    failSend = true
    await setup.mockInput.typeText("/send")
    setup.mockInput.pressEscape()
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    await secondSend.promise
    const toasted = await setup.waitForFrame((frame) => frame.includes("Nothing to send yet"))
    expect(toasted).toContain("Nothing to send yet")
    expect(mutations).toEqual(["send", "send"])

    // Text after /send would be lost, so it is refused and left in the prompt.
    await setup.mockInput.typeText("/send keep going")
    setup.mockInput.pressEscape()
    await setup.renderOnce()
    setup.mockInput.pressEnter()
    const refused = await setup.waitForFrame((frame) => frame.includes("/send takes no arguments"))
    expect(refused).toContain("/send keep going")
    expect(mutations).toEqual(["send", "send"])
  } finally {
    setup.renderer.destroy()
    await task
    await server.stop()
  }
})
