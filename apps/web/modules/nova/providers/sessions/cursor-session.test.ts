import { describe, expect, test } from "bun:test"

import { createCursorSessionManager } from "./cursor-session"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

process.env.NOVA_GATEWAY_SECRET ||= "test-gateway-secret"

function sseResponse(events: Array<{ event: string; data: Record<string, unknown> }>) {
  const body = events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join("")
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } })
}

type Call = { method: string; url: string; body?: unknown }

function fixture(handlers: {
  create?: () => Response
  followUp?: () => Response
  stream?: () => Response
}) {
  const calls: Call[] = []
  const saved = new Map<string, { thread?: string; nativeThread?: string; status?: string; updatedAt?: string; activeTurnId?: string }>()
  const store: CodexSessionStore = {
    load: async (sessionId) => saved.get(sessionId) ?? null,
    save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
  }
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.endsWith("/stream")) return handlers.stream?.() ?? sseResponse([{ event: "done", data: {} }])
    if (method === "POST" && /\/runs(\/|$)/.test(url)) return handlers.followUp?.() ?? new Response(JSON.stringify({ run: { id: "run-2" } }), { status: 200 })
    if (method === "POST" && url.endsWith("/agents")) return handlers.create?.() ?? new Response(JSON.stringify({ agent: { id: "bc-agent-1" }, run: { id: "run-1" } }), { status: 200 })
    return new Response("{}", { status: 200 })
  }) as typeof fetch
  const manager = createCursorSessionManager({
    getApiKey: async () => "cursor-key",
    getUserId: async () => "user-1",
    gatewayOrigin: "http://localhost:3000",
    store,
    turnTimeoutMs: 5_000,
    fetchImpl,
  })
  return { manager, saved, calls }
}

async function collect(manager: ReturnType<typeof createCursorSessionManager>, sessionId: string, content: string, signal?: AbortSignal) {
  const events: CodexSessionEvent[] = []
  const reason = await manager.turn(sessionId, { content, runId: "run-1", signal }, (event) => events.push(event))
  return { events, reason }
}

describe("cursor cloud session manager", () => {
  test("creates a durable agent, streams the run, persists the agent id", async () => {
    const { manager, saved, calls } = fixture({
      stream: () => sseResponse([
        { event: "status", data: { agentId: "bc-agent-1", status: "RUNNING" } },
        { event: "assistant", data: { text: "Hello " } },
        { event: "assistant", data: { text: "Cursor" } },
        { event: "tool_call", data: { callId: "c1", name: "read_file", status: "completed" } },
        { event: "result", data: { runId: "run-1", status: "FINISHED", text: "Done." } },
        { event: "done", data: {} },
      ]),
    })
    const { events, reason } = await collect(manager, "s1", "fix the bug")
    expect(reason).toBe("completed")
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("")
    expect(text).toContain("Hello Cursor")
    expect(text).toContain("Done.")
    expect(events.some((e) => e.type === "status" && e.phase === "tool-result")).toBe(true)
    expect(events.at(-1)).toEqual({ type: "finish", reason: "completed" })
    expect(saved.get("s1")?.nativeThread).toBe("bc-agent-1")
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/v1/agents"))).toBe(true)
    await manager.close()
  })

  test("second turn sends a follow-up run on the same agent", async () => {
    const { manager, saved, calls } = fixture({
      stream: () => sseResponse([
        { event: "result", data: { runId: "run-x", status: "FINISHED", text: "ok" } },
        { event: "done", data: {} },
      ]),
    })
    await collect(manager, "s2", "first")
    await collect(manager, "s2", "second")
    expect(saved.get("s2")?.nativeThread).toBe("bc-agent-1")
    const creates = calls.filter((c) => c.method === "POST" && c.url.endsWith("/v1/agents"))
    const followUps = calls.filter((c) => c.method === "POST" && c.url.includes("/agents/bc-agent-1/runs"))
    expect(creates).toHaveLength(1)
    expect(followUps.length).toBeGreaterThanOrEqual(1)
    await manager.close()
  })

  test("run stream error resolves failed", async () => {
    const { manager } = fixture({
      stream: () => sseResponse([
        { event: "error", data: { message: "boom" } },
        { event: "done", data: {} },
      ]),
    })
    const { events, reason } = await collect(manager, "s3", "hi")
    expect(reason).toBe("failed")
    expect(events.some((e) => e.type === "status" && e.phase === "provider" && e.message.includes("boom"))).toBe(true)
    await manager.close()
  })

  test("missing API key fails before any network call", async () => {
    const calls: Call[] = []
    const manager = createCursorSessionManager({
      getApiKey: async () => null,
      getUserId: async () => "user-1",
      gatewayOrigin: "http://localhost:3000",
      fetchImpl: (async (input: RequestInfo | URL) => { calls.push({ method: "GET", url: String(input) }); return new Response("{}") }) as typeof fetch,
    })
    const { reason } = await collect(manager, "s4", "hi")
    expect(reason).toBe("failed")
    expect(calls).toHaveLength(0)
    await manager.close()
  })
})
