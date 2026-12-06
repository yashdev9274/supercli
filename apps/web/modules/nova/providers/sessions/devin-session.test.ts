import { describe, expect, test } from "bun:test"

import { createDevinSessionManager } from "./devin-session"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

type Call = { method: string; url: string; body?: unknown }

function fixture(handlers: {
  createStatus?: string
  messageStatus?: string
  statuses?: string[]
  messages?: unknown[][]
}) {
  const calls: Call[] = []
  const saved = new Map<string, { thread?: string; nativeThread?: string; status?: string; updatedAt?: string; activeTurnId?: string }>()
  const store: CodexSessionStore = {
    load: async (sessionId) => saved.get(sessionId) ?? null,
    save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
  }
  let statusPolls = 0
  let messagePolls = 0
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (method === "POST" && url.endsWith("/sessions")) {
      return new Response(JSON.stringify({ session_id: "devin-sess-1", url: "https://app.devin.ai/sessions/devin-sess-1", status: "running" }), { status: 200 })
    }
    if (method === "POST" && url.includes("/messages")) {
      return new Response(JSON.stringify({ session_id: "devin-sess-1" }), { status: handlers.messageStatus === "404" ? 404 : 200 })
    }
    if (url.endsWith("/messages")) {
      const round = messagePolls++
      const items = handlers.messages?.[Math.min(round, handlers.messages.length - 1)] ?? [
        { type: "devin_message", message: `Devin output ${round}` },
      ]
      return new Response(JSON.stringify({ items }), { status: 200 })
    }
    if (method === "GET") {
      const status = handlers.statuses?.[Math.min(statusPolls++, handlers.statuses.length - 1)] ?? handlers.createStatus ?? "exit"
      return new Response(JSON.stringify({ session_id: "devin-sess-1", status, status_detail: status === "exit" ? "finished" : null }), { status: 200 })
    }
    return new Response("{}", { status: 200 })
  }) as typeof fetch
  const manager = createDevinSessionManager({
    getCredentials: async () => ({ apiKey: "devin-key", orgId: "org-1" }),
    store,
    pollMs: 1,
    turnTimeoutMs: 5_000,
    fetchImpl,
  })
  return { manager, saved, calls }
}

async function collect(manager: ReturnType<typeof createDevinSessionManager>, sessionId: string, content: string, signal?: AbortSignal) {
  const events: CodexSessionEvent[] = []
  const reason = await manager.turn(sessionId, { content, runId: "run-1", signal }, (event) => events.push(event))
  return { events, reason }
}

describe("devin session manager", () => {
  test("creates a session, polls to exit, drains devin messages", async () => {
    const { manager, saved, calls } = fixture({ statuses: ["running", "exit"] })
    const { events, reason } = await collect(manager, "s1", "fix the bug")
    expect(reason).toBe("completed")
    expect(saved.get("s1")?.nativeThread).toBe("devin-sess-1")
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/organizations/org-1/sessions"))).toBe(true)
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("\n")
    expect(text).toContain("Devin output")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "completed" })
    await manager.close()
  })

  test("second turn sends a follow-up message to the same devin session", async () => {
    const { manager, saved, calls } = fixture({ statuses: ["exit"] })
    await collect(manager, "s2", "first")
    await collect(manager, "s2", "second")
    expect(saved.get("s2")?.nativeThread).toBe("devin-sess-1")
    const creates = calls.filter((c) => c.method === "POST" && c.url.endsWith("/sessions"))
    const messages = calls.filter((c) => c.method === "POST" && c.url.includes("/messages"))
    expect(creates).toHaveLength(1)
    expect(messages).toHaveLength(1)
    await manager.close()
  })

  test("error status resolves failed", async () => {
    const { manager } = fixture({ statuses: ["error"] })
    const { reason } = await collect(manager, "s3", "hi")
    expect(reason).toBe("failed")
    await manager.close()
  })

  test("missing credentials fails before any network call", async () => {
    const calls: Call[] = []
    const manager = createDevinSessionManager({
      getCredentials: async () => null,
      fetchImpl: (async (input: RequestInfo | URL) => { calls.push({ method: "GET", url: String(input) }); return new Response("{}") }) as typeof fetch,
      pollMs: 1,
      turnTimeoutMs: 1_000,
    })
    const { reason } = await collect(manager, "s4", "hi")
    expect(reason).toBe("failed")
    expect(calls).toHaveLength(0)
    await manager.close()
  })
})
