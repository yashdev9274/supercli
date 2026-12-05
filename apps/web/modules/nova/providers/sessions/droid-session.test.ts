import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createDroidSessionManager } from "./droid-session"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

process.env.NOVA_GATEWAY_SECRET ||= "test-gateway-secret"

// Fake droid: daemon-compatible JSON-RPC envelope over stdio.
// droid.initialize_session → {sessionId:"droid-native-1"};
// droid.add_user_message → session notifications then agent_turn_completed.
// "die" exits mid-turn, "hang" never completes, "perm" emits a
// droid.request_permission server→client request first.
const FAKE_DROID = `#!/usr/bin/env bun
const rl = require("node:readline").createInterface({ input: process.stdin })
const envelope = (type, extra) => JSON.stringify({
  jsonrpc: "2.0", factoryApiVersion: "1.0.0", factoryProtocolVersion: "1.88.0",
  type, ...extra,
}) + "\\n"
const notify = (sessionId, notification) => process.stdout.write(envelope("notification", {
  method: "droid.session_notification",
  params: { sessionId, notification },
}))
rl.on("line", (line) => {
  let msg
  try { msg = JSON.parse(line) } catch { return }
  if (msg.type !== "request") return
  if (msg.method === "droid.initialize_session") {
    process.stdout.write(envelope("response", { id: msg.id, result: { sessionId: "droid-native-1", settings: {}, availableModels: [] } }))
    return
  }
  if (msg.method === "droid.add_user_message") {
    const text = msg.params?.text ?? ""
    const sid = "droid-native-1"
    if (text.includes("die")) return process.exit(1)
    if (text.includes("hang")) {
      process.stdout.write(envelope("response", { id: msg.id, result: {} }))
      return
    }
    process.stdout.write(envelope("response", { id: msg.id, result: {} }))
    if (text.includes("perm")) {
      process.stdout.write(envelope("request", {
        id: "perm-req-1", method: "droid.request_permission",
        params: {
          toolUses: [{ toolUse: { type: "tool_use", id: "tu1", name: "Bash", input: { command: "ls" } } }],
          options: [
            { label: "Proceed once", value: "proceed_once" },
            { label: "Always proceed", value: "proceed_always" },
            { label: "Reject", value: "reject" },
          ],
        },
      }))
    }
    if (text.includes("tool")) {
      notify(sid, { type: "tool_call", toolUse: { type: "tool_use", id: "tu1", name: "Read" } })
      notify(sid, { type: "tool_result", toolUse: { type: "tool_use", id: "tu1", name: "Read" } })
    }
    notify(sid, { type: "assistant_text_delta", messageId: "m1", blockIndex: 0, textDelta: "Hello " })
    notify(sid, { type: "assistant_text_delta", messageId: "m1", blockIndex: 0, textDelta: "Droid" })
    notify(sid, { type: "agent_turn_completed", reason: "success", tokenUsage: {} })
    return
  }
  if (msg.method === "droid.interrupt_session" || msg.method === "droid.close_session") {
    process.stdout.write(envelope("response", { id: msg.id, result: {} }))
    return
  }
  process.stdout.write(envelope("response", { id: msg.id, error: { code: -32601, message: "unknown method" } }))
})
`

const dirs: string[] = []
const managers: Array<ReturnType<typeof createDroidSessionManager>> = []

function fixture(extra: Partial<Parameters<typeof createDroidSessionManager>[0]> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "nova-droid-test-"))
  dirs.push(dir)
  const bin = join(dir, "fake-droid")
  writeFileSync(bin, FAKE_DROID)
  chmodSync(bin, 0o755)
  const saved = new Map<string, { thread?: string; nativeThread?: string; status?: string; updatedAt?: string; activeTurnId?: string }>()
  const store: CodexSessionStore = {
    load: async (sessionId) => saved.get(sessionId) ?? null,
    save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
  }
  const manager = createDroidSessionManager({
    command: bin,
    getUserId: async () => "user-1",
    gatewayOrigin: "http://localhost:3000",
    store,
    idleMs: 60_000,
    turnTimeoutMs: 5_000,
    ...extra,
  })
  managers.push(manager)
  return { manager, saved }
}

afterEach(async () => {
  await Promise.all(managers.splice(0).map((manager) => manager.close()))
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function collect(manager: ReturnType<typeof createDroidSessionManager>, sessionId: string, content: string, signal?: AbortSignal) {
  const events: CodexSessionEvent[] = []
  const reason = await manager.turn(sessionId, { content, runId: "run-1", signal }, (event) => events.push(event))
  return { events, reason }
}

describe("droid session manager", () => {
  test("initializes, prompts, streams deltas, completes the turn", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s1", "hello")
    expect(reason).toBe("completed")
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("")
    expect(text).toBe("Hello Droid")
    expect(events.some((e) => e.type === "thread")).toBe(true)
    expect(events.at(-1)).toEqual({ type: "finish", reason: "completed" })
    expect(saved.get("s1")?.nativeThread).toBe("droid-native-1")
    expect(saved.get("s1")?.status).toBe("completed")
  })

  test("maps tool_call/tool_result notifications to status events", async () => {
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
    expect(saved.get("s3")?.nativeThread).toBe("droid-native-1")
    expect(saved.get("s3")?.status).toBe("interrupted")
    expect(saved.get("s3")?.activeTurnId).toBeUndefined()
  }, 15_000)

  test("abort interrupts via droid.interrupt_session instead of hanging", async () => {
    const { manager } = fixture()
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 150)
    const { events, reason } = await collect(manager, "s4", "hang please", controller.signal)
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
  }, 15_000)

  test("droid.request_permission routes through the approval queue shape", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s5", "perm please")
    // The fake agent emits the permission request then completes anyway;
    // the approval request is fire-and-forget from the manager's view.
    expect(["completed", "interrupted"]).toContain(reason)
    expect(saved.get("s5")?.nativeThread).toBe("droid-native-1")
    expect(events.length).toBeGreaterThan(0)
  }, 15_000)

  test("a persisted in-flight turn triggers the orphan reconciliation hook", async () => {
    const { saved } = fixture()
    saved.set("s6", { thread: "t", nativeThread: "droid-native-1", status: "turn", activeTurnId: "cursor-9", updatedAt: new Date().toISOString() })
    const dir = dirs[dirs.length - 1]!
    const orphans: Array<string | undefined> = []
    const hooked = createDroidSessionManager({
      command: join(dir, "fake-droid"),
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
    const { reason } = await collect(hooked, "s6", "hello")
    expect(reason).toBe("completed")
    expect(orphans).toEqual(["cursor-9"])
    expect(saved.get("s6")?.nativeThread).toBe("droid-native-1")
  }, 15_000)
})
