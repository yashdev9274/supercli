import { expect, test } from "bun:test"
import { createDesktopCancellationHandlers, watchCancellation } from "./desktop-cancellation"

test("cancellation is owner-scoped, idempotent and distinguishes requested from stopped", async () => {
  const run = { id: "run1", status: "executing", cancellationAt: null as Date | null }
  let calls = 0
  const handlers = createDesktopCancellationHandlers({
    getUser: async (authorization) => authorization === "Bearer owner" ? { id: "owner" } : null,
    repository: {
      findRun: async (user, session, id) => user === "owner" && session === "s1" && id === run.id ? { ...run } : null,
      requestCancellation: async () => { calls++; run.cancellationAt = new Date(); return 1 },
    },
  })
  const context = { params: Promise.resolve({ sessionId: "s1", runId: "run1" }) }
  const request = (auth = "Bearer owner") => new Request("https://example.test", { headers: { authorization: auth } })
  expect((await handlers.POST(request("Bearer other"), context)).status).toBe(401)
  expect((await handlers.POST(request(), { params: Promise.resolve({ sessionId: "other", runId: "run1" }) })).status).toBe(404)
  const first = await handlers.POST(request(), context)
  expect(first.status).toBe(202)
  expect(await first.json()).toMatchObject({ status: "executing", cancellationRequested: true, terminal: false })
  await handlers.POST(request(), context)
  expect(calls).toBe(1)
  run.status = "cancelled"
  const done = await handlers.GET(request(), context)
  expect(await done.json()).toMatchObject({ status: "cancelled", terminal: true })
})

test("completion racing a cancellation request is reported as completed", async () => {
  let status = "executing"
  const handlers = createDesktopCancellationHandlers({ getUser: async () => ({ id: "u" }), repository: {
    findRun: async () => ({ id: "r", status, cancellationAt: null }),
    requestCancellation: async () => { status = "completed"; return 0 },
  } })
  const result = await handlers.POST(new Request("https://example.test"), { params: Promise.resolve({ sessionId: "s", runId: "r" }) })
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ status: "completed", cancellationRequested: false, terminal: true })
})

test("invalid identifiers and unavailable storage never report cancellation success", async () => {
  let requests = 0
  const handlers = createDesktopCancellationHandlers({ getUser: async () => ({ id: "u" }), repository: {
    findRun: async () => { requests++; throw new Error("database unavailable") },
    requestCancellation: async () => { throw new Error("unexpected write") },
  } })
  const request = new Request("https://example.test")
  expect((await handlers.POST(request, { params: Promise.resolve({ sessionId: "../bad", runId: "r" }) })).status).toBe(400)
  expect(requests).toBe(0)
  expect((await handlers.POST(request, { params: Promise.resolve({ sessionId: "s", runId: "r" }) })).status).toBe(503)
})

test("run watcher reacts to cancellation and ignores a response after cleanup", async () => {
  let resolve!: (value: boolean) => void
  const pending = new Promise<boolean>((done) => { resolve = done })
  const watcher = watchCancellation(() => pending)
  watcher.close()
  resolve(true)
  await pending
  await Promise.resolve()
  expect(watcher.signal.aborted).toBe(false)
  const active = watchCancellation(async () => true)
  await new Promise((done) => setTimeout(done, 0))
  expect(active.signal.aborted).toBe(true)
  active.close()
})
