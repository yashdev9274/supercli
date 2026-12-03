import { describe, expect, test } from "bun:test"

import { createDesktopTurns } from "./desktop-turns"

describe("desktop cloud chat", () => {
  test("forwards plan mode and rejects unknown modes", async () => {
    let body: unknown
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "token" }), fetcher: async (_url, init) => {
      body = JSON.parse(String(init.body))
      return new Response('{"type":"finish","reason":"completed"}\n', { headers: { "content-type": "application/x-ndjson" } })
    } })
    expect((await turns.start({ sessionId: "s1", content: "Plan", model: "deepseek-v4-flash", mode: "unsafe" })).state).toBe("invalid")
    const started = await turns.start({ sessionId: "s1", content: "Plan", model: "deepseek-v4-flash", mode: "plan" })
    expect(started.state).toBe("started")
    await Bun.sleep(10)
    expect(body).toMatchObject({ content: "Plan", mode: "plan" })
  })
  test("agent mode requires a workspace and turns proposals into review-only changes", async () => {
    let requests = 0
    const options = { readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), readToken: async () => ({ access_token: "token" }), fetcher: async () => {
      requests++
      return new Response(JSON.stringify({ type: "file_proposals", proposals: [{ path: "README.md", content: "Updated\n" }, { path: "new.txt", content: "Created\n" }] }) + '\n{"type":"finish","reason":"completed"}\n', { headers: { "content-type": "application/x-ndjson" } })
    } }
    const unbound = createDesktopTurns({ ...options, prepareWorkspace: async () => ({}) })
    const rejected = await unbound.start({ sessionId: "s1", content: "Fix", model: "deepseek-v4-flash", mode: "agent" })
    await Bun.sleep(10)
    expect(requests).toBe(0)
    expect(await unbound.read(rejected.runId!, 0)).toMatchObject({ status: "failed" })
    const bound = createDesktopTurns({ ...options, workspaceAccess: async () => ({ id: "bound", projectId: "project", threadId: "s1", path: "/project", sourceRef: "", baseSha: "", branch: null, mode: "current" }), prepareWorkspace: async () => ({ localWorktree: { sourceRef: "", baseSha: "", paths: ["README.md"] }, localAttachments: [] }) })
    const started = await bound.start({ sessionId: "s1", content: "Fix", model: "deepseek-v4-flash", mode: "agent" })
    await Bun.sleep(10)
    const page = await bound.read(started.runId!, 0)
    expect(page.status).toBe("completed")
    const proposal = page.events.find((event) => event.phase === "file-proposals")
    expect(JSON.parse(proposal!.content!)).toEqual({ changes: [{ action: "update", path: "README.md", content: "Updated\n" }, { action: "create", path: "new.txt", content: "Created\n" }] })
  })
  test("uses the streamed hosted run identity for cancellation without stopping observation", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const encoder = new TextEncoder()
    let cancelCalls = 0
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
      if (url.endsWith("/turn")) return new Response(new ReadableStream({ start(value) {
        controller = value
        value.enqueue(encoder.encode('{"type":"user_message","message":{"id":"message"},"runId":"hosted-1"}\n'))
      } }), { headers: { "content-type": "application/x-ndjson" } })
      expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/sessions/s1/runs/hosted-1/cancel")
      expect(init.method).toBe("POST")
      cancelCalls++
      return Response.json({ runId: "hosted-1", status: "executing", cancellationRequested: true, terminal: false }, { status: 202 })
    } })
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    expect(await turns.read(started.runId, 0)).toMatchObject({ done: false, canCancelHosted: true })
    expect(await turns.cancelHosted(started.runId)).toEqual({ state: "requested", status: "executing" })
    expect(cancelCalls).toBe(1)
    controller.enqueue(encoder.encode('{"type":"finish","reason":"error","runId":"hosted-1"}\n'))
    controller.close()
    await Bun.sleep(10)
    expect(await turns.read(started.runId, 0)).toMatchObject({ done: true, status: "failed" })
    expect(await turns.cancelHosted(started.runId)).toMatchObject({ state: "unavailable" })
  })

  test("rejects a cancellation response for another hosted run", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "token" }), fetcher: async (url) => url.endsWith("/turn") ? new Response(new ReadableStream({ start(value) {
      controller = value
      value.enqueue(new TextEncoder().encode('{"type":"status","message":"Working","runId":"hosted-1"}\n'))
    } }), { headers: { "content-type": "application/x-ndjson" } }) : Response.json({ runId: "other", status: "cancelled", cancellationRequested: true, terminal: true }) })
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    expect(await turns.cancelHosted(started.runId)).toEqual({ state: "unavailable", status: null })
    controller.close()
  })
  test("awaiting input is a paused observation rather than a completed task", async () => {
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "token" }), fetcher: async () => new Response('{"type":"finish","reason":"awaiting_input"}\n', { headers: { "content-type": "application/x-ndjson" } }) })
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    expect(await turns.read(started.runId, 0)).toMatchObject({ done: true, status: "awaiting-input" })
    expect(await turns.stop(started.runId)).toBe(false)
  })

  test("a hosted cancellation finish remains cancelled in the local journal", async () => {
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "token" }), fetcher: async () => new Response('{"type":"finish","reason":"cancelled","runId":"hosted-1"}\n', { headers: { "content-type": "application/x-ndjson" } }) })
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    expect(await turns.read(started.runId, 0)).toMatchObject({ done: true, status: "cancelled" })
  })

  test("stopping cloud observation never reports confirmed hosted cancellation", async () => {
    let requested!: () => void
    const ready = new Promise<void>((resolve) => { requested = resolve })
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "token" }), fetcher: async (_url, init) => new Response(new ReadableStream({ start(controller) {
      requested()
      init.signal?.addEventListener("abort", () => controller.error(new Error("observation aborted")), { once: true })
    } }), { headers: { "content-type": "application/x-ndjson" } }) })
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await ready
    await turns.stop(started.runId)
    await Bun.sleep(10)
    const page = await turns.read(started.runId, 0)
    expect(page).toMatchObject({ done: true, status: "observation-stopped" })
    expect(page.events.at(-1)?.reason).toBe("observation-stopped")
    expect(page.events.some((event) => event.reason === "cancelled")).toBe(false)
  })
  test("streams bounded events from the authenticated desktop endpoint", async () => {
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}),
      readToken: async () => ({ access_token: "test-token" }),
      fetcher: async (url, init) => {
        expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/sessions/session-1/turn")
        expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-token")
        return new Response('{"type":"status","message":"Working"}\n{"type":"text","content":"Hello"}\n{"type":"finish","reason":"completed"}\n', { headers: { "content-type": "application/x-ndjson" } })
      },
    })
    const started = await turns.start({ sessionId: "session-1", content: "Hi", model: "deepseek-v4-flash" })
    expect(started.state).toBe("started")
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    const result = await turns.read(started.runId, 0)
    expect(result.done).toBe(true)
    expect(result.events.map((event) => event.type)).toEqual(["status", "text", "finish"])
    expect((await turns.read(started.runId, result.next)).events).toEqual([])
  })

  test("rejects unsupported models and preserves an error for undeployed endpoints", async () => {
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}), readToken: async () => ({ access_token: "test-token" }), fetcher: async () => new Response(null, { status: 404 }) })
    expect((await turns.start({ sessionId: "s1", content: "Hi", model: "unknown" })).state).toBe("invalid")
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    expect((await turns.read(started.runId, 0)).events[0]?.message).toContain("404")
  })

  test("reassembles split stream chunks and reports an incomplete response", async () => {
    const encoder = new TextEncoder()
    const turns = createDesktopTurns({ readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), prepareWorkspace: async () => ({}),
      readToken: async () => ({ access_token: "test-token" }),
      fetcher: async () => new Response(new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode('{"type":"text","cont'))
        controller.enqueue(encoder.encode('ent":"Hello"}\n'))
        controller.close()
      } }), { headers: { "content-type": "application/x-ndjson" } }),
    })
    const started = await turns.start({ sessionId: "s1", content: "Hi", model: "deepseek-v4-flash" })
    if (!started.runId) throw new Error("Missing run")
    await Bun.sleep(10)
    const result = await turns.read(started.runId, 0)
    expect(result.events[0]).toMatchObject({ type: "text", content: "Hello" })
    expect(result.events[1]?.message).toContain("ended unexpectedly")
  })
})
