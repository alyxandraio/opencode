import { expect } from "bun:test"
import { App } from "@opencode/core/app"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { ModelsDev } from "@opencode/core/models-dev"
import { SessionExecution } from "@opencode/core/session/execution"
import { Session } from "@opencode/schema/session"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Deferred, Effect, Layer, Schema } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createEmbeddedRoutes } from "../src/routes"

const SessionResponse = Schema.Struct({ data: Schema.toEncoded(Session.Info) })

const makeServer = Effect.fn(function* () {
  const dir = yield* tmpdirScoped()
  const resumed: string[] = []
  const resumeSeen = yield* Deferred.make<string>()
  const execution = Layer.succeed(
    SessionExecution.Service,
    SessionExecution.Service.of({
      active: Effect.succeed(new Set()),
      isActive: () => Effect.succeed(false),
      resume: (sessionID) =>
        Effect.sync(() => {
          resumed.push(sessionID)
        }).pipe(Effect.andThen(Deferred.succeed(resumeSeen, sessionID)), Effect.asVoid),
      wake: () => Effect.void,
      interrupt: () => Effect.succeed(false),
      awaitIdle: () => Effect.void,
    }),
  )
  const replacements: LayerNode.Replacements = [
    Global.node.replace(tempGlobalLayer),
    Database.node.replace(Database.node),
    Bus.node.replace(Bus.node),
    App.node.replace(App.node),
    ModelsDev.node.replace(ModelsDev.configured({ fetch: false })),
    Watcher.node.replace(Watcher.configured({ enabled: false })),
    SessionExecution.node.replace(execution),
  ]
  const context = yield* Layer.build(
    createEmbeddedRoutes({}, replacements).pipe(Layer.provide(HttpServer.layerServices)),
  )
  const handler = Context.get(context, HttpRouter.HttpRouter).asHttpEffect().pipe(HttpEffect.toWebHandlerWith(context))
  const request = (path: string, method: string, body?: unknown) =>
    Effect.promise(async () => {
      const response = await handler(
        new Request(`http://opencode.local${path}`, {
          method,
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      )
      return {
        status: response.status,
        body: response.status === 204 ? undefined : await response.json(),
      }
    })
  return { dir: dir.path, request, resumed, resumeSeen }
})

it.live("POST /api/session/:sessionID/send rejects missing and empty sessions", () =>
  Effect.gen(function* () {
    const server = yield* makeServer()

    const missing = yield* server.request("/api/session/ses_missing_send/send", "POST")
    expect(missing.status).toBe(404)
    expect(missing.body).toMatchObject({ _tag: "SessionNotFoundError" })

    const created = yield* server.request("/api/session", "POST", { location: { directory: server.dir } })
    expect(created.status).toBe(200)
    const sessionID = Schema.decodeUnknownSync(SessionResponse)(created.body).data.id

    const empty = yield* server.request(`/api/session/${sessionID}/send`, "POST")
    expect(empty.status).toBe(400)
    expect(empty.body).toMatchObject({ _tag: "InvalidRequestError", message: "Nothing to send yet" })

    const switched = yield* server.request(`/api/session/${sessionID}/agent`, "POST", { agent: "build" })
    expect(switched.status).toBe(204)

    const metadataOnly = yield* server.request(`/api/session/${sessionID}/send`, "POST")
    expect(metadataOnly.status).toBe(400)
    expect(metadataOnly.body).toMatchObject({ _tag: "InvalidRequestError", message: "Nothing to send yet" })
    expect(server.resumed).toEqual([])
  }).pipe(Effect.scoped),
)

it.live("POST /api/session/:sessionID/send triggers execution and leaves archived state intact", () =>
  Effect.gen(function* () {
    const server = yield* makeServer()

    const created = yield* server.request("/api/session", "POST", { location: { directory: server.dir } })
    const sessionID = Schema.decodeUnknownSync(SessionResponse)(created.body).data.id
    expect((yield* server.request(`/api/session/${sessionID}`, "PATCH", { archived: true })).status).toBe(204)
    expect(
      (yield* server.request(`/api/session/${sessionID}/prompt`, "POST", { text: "queued", resume: false })).status,
    ).toBe(200)

    const sent = yield* server.request(`/api/session/${sessionID}/send`, "POST")
    expect(sent.status).toBe(204)
    expect(yield* Deferred.await(server.resumeSeen)).toBe(sessionID)
    expect(server.resumed).toEqual([sessionID])

    const after = yield* server.request(`/api/session/${sessionID}`, "GET")
    expect(after.status).toBe(200)
    expect(Schema.decodeUnknownSync(SessionResponse)(after.body).data.time.archived).toBeDefined()
  }).pipe(Effect.scoped),
)
