import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createClaudeSessionManager, type ClaudeSessionTokens } from "./claude-session"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

process.env.NOVA_GATEWAY_SECRET ||= "test-gateway-secret"

// Fake `claude -p --input-format stream-json --output-format stream-json`.
// Emits init/assistant/result NDJSON per user message; "die" exits mid-turn,
// "hang" never finishes, "can_use_tool" triggers a control_request that the
// manager must answer via control_response before emitting result.
const FAKE_CLAUDE = `#!/usr/bin/env bun
const rl = require("node:readline").createInterface({ input: process.stdin })
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n")
let sessionId = "claude-native-1"
const maybeFinish = (pending) => {
  if (!pending?.waiting) return
  pending.waiting = false
  send({ type: "result", subtype: "success", is_error: false, session_id: sessionId, num_turns: 1 })
}
rl.on("line", (line) => {
  let message
  try { message = JSON.parse(line) } catch { return }
  if (message.type === "control_response") {
    const pending = globalThis.__pending
    if (pending?.requestId === message.response?.request_id) maybeFinish(pending)
    return
  }
  if (message.type !== "user") return
  const text = message.message?.content?.[0]?.text ?? ""
  send({ type: "system", subtype: "init", session_id: sessionId, cwd: "/tmp", tools: [] })
  if (text.includes("die")) process.exit(1)
  if (text.includes("hang")) return
  if (text.includes("tool")) {
    send({ type: "assistant", message: { role: "assistant", content: [
      { type: "text", text: "Using a tool" },
      { type: "tool_use", id: "tu_1", name: "Bash", input: { command: "ls" } },
    ] } })
    send({ type: "user", message: { role: "user", content: [
      { type: "tool_result", tool_use_id: "tu_1", content: "file.txt" },
    ] } })
    send({ type: "result", subtype: "success", is_error: false, session_id: sessionId, num_turns: 1 })
    return
  }
  if (text.includes("permission")) {
    globalThis.__pending = { waiting: true, requestId: "req_1" }
    send({ type: "control_request", request_id: "req_1", request: {
      subtype: "can_use_tool", tool_name: "Bash",
      input: { command: "rm -rf /tmp/x" },
    } })
    return
  }
  send({ type: "assistant", message: { role: "assistant", content: [
    { type: "text", text: "Hello " },
    { type: "text", text: "world" },
  ] } })
  send({ type: "result", subtype: "success", is_error: false, session_id: sessionId, num_turns: 1 })
})
`

const dirs: string[] = []
const managers: Array<ReturnType<typeof createClaudeSessionManager>> = []

function fixture(tokens: ClaudeSessionTokens | null = { oauthToken: "sk-ant-oat-test" }) {
  const dir = mkdtempSync(join(tmpdir(), "nova-claude-test-"))
  dirs.push(dir)
  const bin = join(dir, "fake-claude")
  writeFileSync(bin, FAKE_CLAUDE)
  chmodSync(bin, 0o755)
  const saved = new Map<string, { thread?: string; nativeThread?: string; status?: string; updatedAt?: string; activeTurnId?: string }>()
  const store: CodexSessionStore = {
    load: async (sessionId) => saved.get(sessionId) ?? null,
    save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
  }
  const manager = createClaudeSessionManager({
    getTokens: async () => tokens,
    getUserId: async () => "user-1",
    gatewayOrigin: "http://localhost:3000",
    store,
    claudeBin: bin,
    idleMs: 60_000,
    turnTimeoutMs: 5_000,
  })
  managers.push(manager)
  return { manager, saved, bin }
}

afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function collect(manager: ReturnType<typeof createClaudeSessionManager>, sessionId: string, content: string, signal?: AbortSignal) {
  const events: CodexSessionEvent[] = []
  const reason = await manager.turn(sessionId, { content, runId: "run-1", signal }, (event) => events.push(event))
  return { events, reason }
}

describe("claude stream-json session manager", () => {
  test("streams text/tool events and persists the native session", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s1", "use a tool")
    expect(reason).toBe("completed")
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("")
    expect(text).toBe("Using a tool")
    expect(events.some((e) => e.type === "status" && e.phase === "tool")).toBe(true)
    expect(events.some((e) => e.type === "status" && e.phase === "tool-result")).toBe(true)
    expect(events.at(-1)).toEqual({ type: "finish", reason: "completed" })
    expect(saved.get("s1")?.nativeThread).toBe("claude-native-1")
    expect(saved.get("s1")?.status).toBe("completed")
  })

  test("emits assistant text blocks and completes", async () => {
    const { manager } = fixture()
    const { events, reason } = await collect(manager, "s2", "hello")
    expect(reason).toBe("completed")
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("")
    expect(text).toBe("Hello world")
  })

  test("requires credentials before spawning", async () => {
    const { manager } = fixture(null)
    await expect(collect(manager, "s3", "hello")).rejects.toThrow("Claude Code requires")
  })

  test("provider death mid-turn resolves interrupted and keeps the thread", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s4", "please die")
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
    expect(saved.get("s4")?.nativeThread).toBe("claude-native-1")
    expect(saved.get("s4")?.status).toBe("interrupted")
    expect(saved.get("s4")?.activeTurnId).toBeUndefined()
  }, 15_000)

  test("abort signal interrupts the turn instead of hanging", async () => {
    const { manager } = fixture()
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 150)
    const { events, reason } = await collect(manager, "s5", "hang please", controller.signal)
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
  }, 15_000)

  test("a persisted in-flight turn triggers the orphan reconciliation hook", async () => {
    const { saved, bin } = fixture()
    saved.set("s6", { thread: "t", nativeThread: "claude-native-1", status: "turn", activeTurnId: "cursor-9", updatedAt: new Date().toISOString() })
    const orphans: Array<string | undefined> = []
    const hooked = createClaudeSessionManager({
      getTokens: async () => ({ oauthToken: "sk-ant-oat-test" }),
      getUserId: async () => "user-1",
      gatewayOrigin: "http://localhost:3000",
      store: {
        load: async (sessionId) => saved.get(sessionId) ?? null,
        save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
      },
      onOrphanedTurn: (sessionId, activeRunId) => { orphans.push(activeRunId) },
      claudeBin: bin,
      idleMs: 60_000,
      turnTimeoutMs: 5_000,
    })
    managers.push(hooked)
    const { reason } = await collect(hooked, "s6", "hello")
    expect(reason).toBe("completed")
    expect(orphans).toEqual(["cursor-9"])
    expect(saved.get("s6")?.nativeThread).toBe("claude-native-1")
  }, 15_000)
})
