import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createAcpSessionManager } from "./acp-session"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

process.env.NOVA_GATEWAY_SECRET ||= "test-gateway-secret"

// Fake ACP agent: NDJSON JSON-RPC over stdio.
// initialize → caps; session/new → {sessionId:"acp-1"}; session/prompt →
// streams session/update chunks then responds {stopReason:"end_turn"}.
// "die" exits mid-prompt, "hang" never responds.
const FAKE_ACP = `#!/usr/bin/env bun
const rl = require("node:readline").createInterface({ input: process.stdin })
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n")
const respond = (id, result) => send({ jsonrpc: "2.0", id, result })
const update = (sessionId, u) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } })
rl.on("line", (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === "initialize") {
    return respond(msg.id, { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] })
  }
  if (msg.method === "session/new") return respond(msg.id, { sessionId: "acp-native-1" })
  if (msg.method === "session/load") return respond(msg.id, {})
  if (msg.method === "session/prompt") {
    const sessionId = msg.params?.sessionId
    const text = msg.params?.prompt?.[0]?.text ?? ""
    if (text.includes("die")) return process.exit(1)
    if (text.includes("hang")) return
    if (text.includes("tool")) {
      update(sessionId, { sessionUpdate: "tool_call", toolCallId: "tc1", title: "Run ls", kind: "execute", status: "pending" })
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "tc1", status: "completed" })
    }
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello " } })
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ACP" } })
    return respond(msg.id, { stopReason: "end_turn" })
  }
  respond(msg.id, {})
})
`

const dirs: string[] = []
const managers: Array<ReturnType<typeof createAcpSessionManager>> = []

function fixture(command = "fake-acp") {
  const dir = mkdtempSync(join(tmpdir(), "nova-acp-test-"))
  dirs.push(dir)
  const bin = join(dir, command)
  writeFileSync(bin, FAKE_ACP)
  chmodSync(bin, 0o755)
  const saved = new Map<string, { thread?: string; nativeThread?: string; status?: string; updatedAt?: string; activeTurnId?: string }>()
  const store: CodexSessionStore = {
    load: async (sessionId) => saved.get(sessionId) ?? null,
    save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
  }
  const manager = createAcpSessionManager({
    command: bin,
    getUserId: async () => "user-1",
    gatewayOrigin: "http://localhost:3000",
    store,
    idleMs: 60_000,
    turnTimeoutMs: 5_000,
  })
  managers.push(manager)
  return { manager, saved }
}

afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function collect(manager: ReturnType<typeof createAcpSessionManager>, sessionId: string, content: string, signal?: AbortSignal) {
  const events: CodexSessionEvent[] = []
  const reason = await manager.turn(sessionId, { content, runId: "run-1", signal }, (event) => events.push(event))
  return { events, reason }
}

describe("acp session manager", () => {
  test("handshakes, prompts, streams chunks, persists the session", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s1", "hello")
    expect(reason).toBe("completed")
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("")
    expect(text).toBe("Hello ACP")
    expect(events.some((e) => e.type === "thread")).toBe(true)
    expect(events.at(-1)).toEqual({ type: "finish", reason: "completed" })
    expect(saved.get("s1")?.nativeThread).toBe("acp-native-1")
    expect(saved.get("s1")?.status).toBe("completed")
  })

  test("maps tool_call updates to status events", async () => {
    const { manager } = fixture()
    const { events, reason } = await collect(manager, "s2", "use tool")
    expect(reason).toBe("completed")
    expect(events.some((e) => e.type === "status" && e.phase === "tool")).toBe(true)
    expect(events.some((e) => e.type === "status" && e.phase === "tool-result")).toBe(true)
  })

  test("provider death mid-turn resolves interrupted and keeps the session", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s3", "please die")
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
    expect(saved.get("s3")?.nativeThread).toBe("acp-native-1")
    expect(saved.get("s3")?.status).toBe("interrupted")
    expect(saved.get("s3")?.activeTurnId).toBeUndefined()
  }, 15_000)

  test("abort signal interrupts the turn instead of hanging", async () => {
    const { manager } = fixture()
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 150)
    const { events, reason } = await collect(manager, "s4", "hang please", controller.signal)
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
  }, 15_000)

  test("a persisted in-flight turn triggers the orphan reconciliation hook", async () => {
    const { saved } = fixture()
    saved.set("s5", { thread: "t", nativeThread: "acp-native-1", status: "turn", activeTurnId: "cursor-9", updatedAt: new Date().toISOString() })
    const dir = dirs[dirs.length - 1]!
    const orphans: Array<string | undefined> = []
    const hooked = createAcpSessionManager({
      command: join(dir, "fake-acp"),
      getUserId: async () => "user-1",
      gatewayOrigin: "http://localhost:3000",
      store: {
        load: async (sessionId) => saved.get(sessionId) ?? null,
        save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
      },
      onOrphanedTurn: (sessionId, activeRunId) => { orphans.push(activeRunId) },
      idleMs: 60_000,
      turnTimeoutMs: 5_000,
    })
    managers.push(hooked)
    const { reason } = await collect(hooked, "s5", "hello")
    expect(reason).toBe("completed")
    expect(orphans).toEqual(["cursor-9"])
    expect(saved.get("s5")?.nativeThread).toBe("acp-native-1")
  }, 15_000)
})
