import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createCodexSessionManager, type CodexSessionEvent, type CodexSessionStore } from "./codex-app-server"

process.env.NOVA_GATEWAY_SECRET ||= "test-gateway-secret"

const FAKE_CODEX = `#!/usr/bin/env bun
const rl = require("node:readline").createInterface({ input: process.stdin })
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n")
const reply = (id, result) => send({ jsonrpc: "2.0", id, result })
const notify = (method, params) => send({ jsonrpc: "2.0", method, params })
let activeTurn = null
let pendingApproval = false
let approvalDeclined = false
const maybeComplete = (threadId) => {
  if (!pendingApproval || !approvalDeclined) return
  pendingApproval = false
  notify("turn/completed", { threadId, turn: { id: "turn-1", status: "completed" } })
}
rl.on("line", (line) => {
  let message
  try { message = JSON.parse(line) } catch { return }
  // Client→server response to our approval request (id 999, no method).
  if (message.id === 999 && message.method === undefined) {
    approvalDeclined = Boolean(message.error) || message.result?.decision === "decline" || message.result?.decision === "cancel"
    maybeComplete(activeTurn?.threadId)
    return
  }
  if (message.id === undefined) return
  const { id, method, params } = message
  if (method === "initialize") return reply(id, { userAgent: "fake" })
  if (method === "thread/start") return reply(id, { thread: { id: "native-1" } })
  if (method === "thread/resume") return reply(id, { thread: { id: params?.threadId } })
  if (method === "turn/start") {
    const threadId = params?.threadId
    const text = params?.input?.[0]?.text ?? ""
    activeTurn = { threadId, turnId: "turn-1" }
    if (text.includes("die")) return process.exit(1)
    if (text.includes("approval")) {
      send({ jsonrpc: "2.0", id: 999, method: "item/commandExecution/requestApproval", params: { threadId, command: "rm -rf /" } })
    }
    notify("turn/started", { threadId, turn: { id: "turn-1" } })
    notify("item/agentMessage/delta", { threadId, delta: "Hello " })
    notify("item/agentMessage/delta", { threadId, delta: "world" })
    notify("item/started", { threadId, item: { type: "commandExecution", tool: "shell" } })
    notify("item/completed", { threadId, item: { type: "commandExecution", tool: "shell", command: "ls" } })
    reply(id, { turn: { id: "turn-1" } })
    if (!text.includes("hang") && !text.includes("approval")) {
      notify("turn/completed", { threadId, turn: { id: "turn-1", status: "completed" } })
    }
    if (text.includes("approval")) pendingApproval = true
    return
  }
  if (method === "turn/interrupt") {
    const threadId = params?.threadId
    if (activeTurn?.threadId === threadId) {
      notify("turn/completed", { threadId, turn: { id: activeTurn.turnId, status: "interrupted" } })
      activeTurn = null
    }
    return reply(id, {})
  }
  reply(id, {})
})
`

const dirs: string[] = []
const managers: Array<ReturnType<typeof createCodexSessionManager>> = []

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "nova-codex-test-"))
  dirs.push(dir)
  const bin = join(dir, "fake-codex")
  writeFileSync(bin, FAKE_CODEX)
  chmodSync(bin, 0o755)
  const saved = new Map<string, { thread?: string; nativeThread?: string; status?: string; updatedAt?: string; activeTurnId?: string }>()
  const store: CodexSessionStore = {
    load: async (sessionId) => saved.get(sessionId) ?? null,
    // Mirrors prismaSessionStore: each save replaces the whole record.
    save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
  }
  const manager = createCodexSessionManager({
    getTokens: async () => ({ access_token: "at", refresh_token: "rt", id_token: "it", account_id: "acct" }),
    getUserId: async () => "user-1",
    gatewayOrigin: "http://localhost:3000",
    store,
    codexBin: bin,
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

async function collect(manager: ReturnType<typeof createCodexSessionManager>, sessionId: string, content: string, signal?: AbortSignal) {
  const events: CodexSessionEvent[] = []
  const reason = await manager.turn(sessionId, { content, signal }, (event) => events.push(event))
  return { events, reason }
}

describe("codex app-server session manager", () => {
  test("runs a turn, streams text/status, and persists the native thread", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s1", "hello")
    expect(reason).toBe("completed")
    const text = events.filter((e) => e.type === "text").map((e) => e.type === "text" ? e.content : "").join("")
    expect(text).toBe("Hello world")
    expect(events.some((e) => e.type === "status" && e.phase === "tool")).toBe(true)
    expect(events.some((e) => e.type === "status" && e.phase === "tool-result")).toBe(true)
    expect(events.at(-1)).toEqual({ type: "finish", reason: "completed" })
    expect(saved.get("s1")?.nativeThread).toBe("native-1")
    expect(saved.get("s1")?.status).toBe("completed")
  })

  test("surfaces and declines server→client approval requests", async () => {
    const { manager } = fixture()
    // The fake only emits turn/completed after receiving our decline response,
    // so a completed turn proves the request was answered with a decline.
    const { events, reason } = await collect(manager, "s2", "please approval")
    expect(reason).toBe("completed")
    const approval = events.find((e) => e.type === "status" && e.phase === "approval")
    expect(approval?.type === "status" && approval.message).toContain("requestApproval")
  })

  test("abort signal interrupts the turn instead of hanging", async () => {
    const { manager } = fixture()
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 150)
    const { events, reason } = await collect(manager, "s3", "hang please", controller.signal)
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
  }, 15_000)

  test("provider death mid-turn resolves interrupted and keeps the thread", async () => {
    const { manager, saved } = fixture()
    const { events, reason } = await collect(manager, "s4", "please die")
    expect(reason).toBe("interrupted")
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
    // Thread + cursor state: the turn ended, so no activeTurnId remains, but
    // the native thread is preserved for the next turn's thread/resume.
    expect(saved.get("s4")?.nativeThread).toBe("native-1")
    expect(saved.get("s4")?.status).toBe("interrupted")
    expect(saved.get("s4")?.activeTurnId).toBeUndefined()
  }, 15_000)

  test("persists activeTurnId while a turn is in flight", async () => {
    const { manager, saved } = fixture()
    const controller = new AbortController()
    const events: CodexSessionEvent[] = []
    const pending = manager.turn("s5", { content: "hang please", signal: controller.signal }, (event) => events.push(event))
    // Wait until the turn is actually in flight, then inspect the cursor.
    for (let i = 0; i < 100 && !saved.get("s5")?.activeTurnId; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(saved.get("s5")?.activeTurnId).toBe("turn-1")
    expect(saved.get("s5")?.status).toBe("turn")
    controller.abort()
    const reason = await pending
    expect(reason).toBe("interrupted")
    expect(saved.get("s5")?.activeTurnId).toBeUndefined()
    expect(saved.get("s5")?.status).toBe("interrupted")
  }, 15_000)

  test("a persisted in-flight turn triggers the orphan reconciliation hook", async () => {
    const { saved, bin } = fixture()
    // Simulate a runtime that died mid-turn: cursor left behind, no live entry.
    saved.set("s6", { thread: "t", nativeThread: "native-1", status: "turn", activeTurnId: "turn-9", updatedAt: new Date().toISOString() })
    const orphans: string[] = []
    const hooked = createCodexSessionManager({
      getTokens: async () => ({ access_token: "at" }),
      getUserId: async () => "user-1",
      gatewayOrigin: "http://localhost:3000",
      store: {
        load: async (sessionId) => saved.get(sessionId) ?? null,
        save: async (sessionId, value) => { saved.set(sessionId, { ...value }) },
      },
      onOrphanedTurn: (sessionId, activeRunId) => { orphans.push(`${sessionId}:${activeRunId ?? ""}`) },
      codexBin: bin,
      idleMs: 60_000,
      turnTimeoutMs: 5_000,
    })
    managers.push(hooked)
    const { reason } = await collect(hooked, "s6", "hello")
    expect(reason).toBe("completed")
    expect(orphans).toEqual(["s6:"])
    // The resumed thread continues on the same native thread id.
    expect(saved.get("s6")?.nativeThread).toBe("native-1")
  }, 15_000)
})
