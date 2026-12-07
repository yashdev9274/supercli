import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"

import { issueGatewayGrant } from "../../gateway/token"
import { requestAgentToolApproval } from "../agent-interactions"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"
import { workspaceGitHubEnv } from "./workspace-env"

/**
 * Web-lane ACP (Agent Client Protocol) provider sessions — shared transport
 * for agents that speak ACP over stdio NDJSON: `opencode acp`,
 * `gemini --experimental-acp`, and any future ACP agent.
 *
 * Protocol (agentclientprotocol.com):
 *   → initialize {protocolVersion, clientCapabilities}
 *   → session/new {cwd, mcpServers} | session/load {sessionId, cwd, mcpServers}
 *   → session/prompt {sessionId, prompt:[{type:"text",text}]}
 *   ← session/update notifications (agent_message_chunk, tool_call, …)
 *   ← session/request_permission → {outcome:{outcome:"selected",optionId}}
 *   ← fs/*, terminal/* requests — declined (we advertise no such caps)
 */

export type AcpSessionOptions = {
  /** Command + args that start the ACP server (e.g. ["opencode","acp"]). */
  command: string
  args?: string[]
  /** Extra env injected into the agent process (provider credentials). */
  env?: Record<string, string | undefined>
  /** Per-session env resolved at spawn (vault credentials → CLI env vars). */
  getEnv?: (sessionId: string) => Promise<Record<string, string | undefined>>
  cwd?: string
  getUserId: (sessionId: string) => Promise<string | null>
  gatewayOrigin: string
  store?: CodexSessionStore
  idleMs?: number
  turnTimeoutMs?: number
  onOrphanedTurn?: (sessionId: string, activeRunId?: string) => Promise<void> | void
}

const DEFAULT_IDLE_MS = 10 * 60_000
const DEFAULT_TURN_TIMEOUT_MS = 300_000
const ACP_PROTOCOL_VERSION = 1

/**
 * ACP session/new mcpServers accepts stdio {command,args,env} or sse {type,url}
 * entries — not streamable-http. The Nova gateway speaks streamable-HTTP POST,
 * so we bridge it through a tiny node -e stdio↔HTTP forwarder. Works for any
 * ACP agent regardless of its MCP transport support.
 */
export const MCP_STDIO_BRIDGE = `
const url = process.argv[1]
let buf = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => {
  buf += chunk
  let i
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim()
    buf = buf.slice(i + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: line })
      .then(async (res) => {
        const text = (await res.text()).trim()
        if (msg.id !== undefined && text) process.stdout.write(text + "\\n")
      })
      .catch(() => undefined)
  }
})
`

type Entry = {
  child: ChildProcess
  dead: boolean
  exited: Promise<void>
  acpSessionId?: string  // provider session id (nativeThread)
  thread?: string        // our stable uuid
  nextId: number
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>
  buffer: string
  busy: boolean
  idle?: ReturnType<typeof setTimeout>
  /** Per-turn sinks, refreshed each turn() call. */
  emit?: (e: CodexSessionEvent) => void
  runId?: string
}

function gatewayOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_BASE_URL
    || process.env.BETTER_AUTH_URL
    || process.env.NEXT_PUBLIC_APP_URL
    || process.env.NEXT_PUBLIC_BETTER_AUTH_URL
    || "http://localhost:3000"
  return raw.replace(/\/+$/, "")
}

export function createAcpSessionManager(options: AcpSessionOptions) {
  const sessions = new Map<string, Entry>()
  const store = options.store ?? { load: async () => null, save: async () => {} }
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS
  const turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS

  function send(entry: Entry, message: Record<string, unknown>) {
    try { entry.child.stdin?.write(`${JSON.stringify(message)}\n`) } catch { /* gone */ }
  }

  function rpc(entry: Entry, method: string, params: unknown): Promise<unknown> {
    const id = entry.nextId++
    return new Promise((resolve, reject) => {
      entry.pending.set(id, { resolve, reject })
      send(entry, { jsonrpc: "2.0", id, method, params })
    })
  }

  function respond(entry: Entry, id: number | string, result: unknown) {
    send(entry, { jsonrpc: "2.0", id, result })
  }
  function respondError(entry: Entry, id: number | string, message: string) {
    send(entry, { jsonrpc: "2.0", id, error: { code: -32601, message } })
  }

  /** Agent→client requests we must answer (permissions; everything else declines). */
  async function onAgentRequest(sessionId: string, entry: Entry, id: number | string, method: string, params: Record<string, unknown>) {
    const emit = entry.emit ?? (() => undefined)
    if (method === "session/request_permission") {
      const toolCall = (params.toolCall ?? {}) as Record<string, unknown>
      const title = String(toolCall.title ?? toolCall.kind ?? "tool")
      const choices = Array.isArray(params.options) ? params.options as Array<Record<string, unknown>> : []
      const allow = choices.find((o) => /allow/i.test(String(o.kind ?? o.name ?? ""))) ?? choices[0]
      const deny = choices.find((o) => /reject|deny/i.test(String(o.kind ?? o.name ?? ""))) ?? choices[choices.length - 1]
      emit({ type: "status", phase: "approval", message: `Approval requested: ${title}`.slice(0, 300) })
      const decision = await requestAgentToolApproval({
        sessionId,
        runId: entry.runId ?? randomUUID(),
        surfaceId: null,
        key: `acp:${sessionId}:${String(id)}`,
        toolName: `acp/${title}`.slice(0, 200),
        args: { toolCall: toolCall.rawInput ?? toolCall },
        onActivity: (activity) => emit({ type: "interaction", activity }),
      }).catch((): { approved: boolean; pending?: boolean } => ({ approved: false }))
      const chosen = decision.approved ? allow : deny
      respond(entry, id, { outcome: chosen
        ? { outcome: "selected", optionId: String(chosen.optionId ?? "") }
        : { outcome: "cancelled" } })
      return
    }
    // fs/read_text_file, fs/write_text_file, terminal/* — we advertise no
    // client capabilities, so agents should not send these; decline anyway.
    respondError(entry, id, `Method not found: ${method}`)
  }

  function handleMessage(entry: Entry, sessionId: string, msg: Record<string, unknown>) {
    const emit = entry.emit ?? (() => undefined)
    // Response to a client→agent request.
    if (msg.id !== undefined && msg.method === undefined) {
      const pending = entry.pending.get(Number(msg.id))
      if (pending) {
        entry.pending.delete(Number(msg.id))
        if (msg.error) pending.reject(new Error(String((msg.error as { message?: string }).message ?? "ACP error")))
        else pending.resolve(msg.result)
      }
      return
    }
    const method = String(msg.method ?? "")
    const params = (msg.params ?? {}) as Record<string, unknown>
    // Agent→client request (has id + method).
    if (msg.id !== undefined && method) {
      void onAgentRequest(sessionId, entry, msg.id as number | string, method, params)
      return
    }
    // Notification.
    if (method === "session/update") {
      const update = (params.update ?? {}) as Record<string, unknown>
      const kind = String(update.sessionUpdate ?? "")
      if (kind === "agent_message_chunk") {
        const content = update.content as { type?: string; text?: string } | undefined
        if (content?.type === "text" && content.text) emit({ type: "text", content: content.text })
      } else if (kind === "agent_thought_chunk") {
        const content = update.content as { type?: string; text?: string } | undefined
        if (content?.text) emit({ type: "status", phase: "reasoning", message: content.text.slice(0, 300) })
      } else if (kind === "tool_call") {
        emit({ type: "status", phase: "tool", message: `Tool · ${String(update.title ?? update.kind ?? "call")}`.slice(0, 300) })
      } else if (kind === "tool_call_update") {
        const status = String(update.status ?? "")
        if (status === "completed" || status === "failed") {
          emit({ type: "status", phase: "tool-result", message: `${status === "failed" ? "Failed" : "Done"} · ${String(update.title ?? "")}`.slice(0, 300) })
        }
      } else if (kind === "plan") {
        const entries = Array.isArray(update.entries) ? update.entries as Array<Record<string, unknown>> : []
        const active = entries.find((e) => e.status === "in_progress") ?? entries[0]
        if (active) emit({ type: "status", phase: "plan", message: String(active.content ?? "").slice(0, 300) })
      }
      return
    }
  }

  function attach(entry: Entry, sessionId: string) {
    entry.child.stdout?.setEncoding("utf8")
    entry.child.stdout?.on("data", (chunk: string) => {
      entry.buffer += chunk
      let idx: number
      while ((idx = entry.buffer.indexOf("\n")) >= 0) {
        const line = entry.buffer.slice(0, idx).trim()
        entry.buffer = entry.buffer.slice(idx + 1)
        if (!line) continue
        let msg: Record<string, unknown>
        try { msg = JSON.parse(line) as Record<string, unknown> } catch { continue }
        handleMessage(entry, sessionId, msg)
      }
    })
  }

  async function closeEntry(sessionId: string) {
    const entry = sessions.get(sessionId)
    if (!entry) return
    sessions.delete(sessionId)
    if (entry.idle) clearTimeout(entry.idle)
    try { entry.child.kill("SIGTERM") } catch { /* gone */ }
    setTimeout(() => { try { entry.child.kill("SIGKILL") } catch { /* gone */ } }, 5_000).unref()
  }

  function touch(sessionId: string, entry: Entry) {
    if (entry.idle) clearTimeout(entry.idle)
    entry.idle = setTimeout(() => void closeEntry(sessionId), idleMs)
    entry.idle.unref?.()
  }

  async function entryFor(sessionId: string, emit: (e: CodexSessionEvent) => void, cwd?: string): Promise<Entry> {
    const existing = sessions.get(sessionId)
    if (existing && !existing.dead) { existing.emit = emit; touch(sessionId, existing); return existing }
    if (existing) {
      sessions.delete(sessionId)
      if (existing.idle) clearTimeout(existing.idle)
      try { existing.child.kill("SIGKILL") } catch { /* gone */ }
    }

    const userId = await options.getUserId(sessionId)
    const grant = userId ? issueGatewayGrant({ sessionId, userId }) : null
    const origin = options.gatewayOrigin ?? gatewayOrigin()
    const gatewayUrl = grant ? `${origin}/api/nova/gateway?grant=${encodeURIComponent(grant)}` : undefined
    const mcpServers = gatewayUrl
      ? [{
          name: "nova",
          command: process.execPath,
          args: ["-e", MCP_STDIO_BRIDGE, gatewayUrl],
          env: [],
        }]
      : []

    const sessionEnv = options.getEnv ? await options.getEnv(sessionId).catch(() => ({})) : {}
    const child = spawn(options.command, options.args ?? [], {
      env: { ...process.env, ...options.env, ...sessionEnv, ...workspaceGitHubEnv(cwd) },
      cwd: cwd ?? options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
    })
    child.stderr?.resume()
    const exited = new Promise<void>((resolve) => {
      child.on("exit", () => resolve())
      child.on("error", () => resolve())
    })
    const entry: Entry = {
      child, dead: false, exited, nextId: 1,
      pending: new Map(), buffer: "", busy: false, emit,
    }
    sessions.set(sessionId, entry)
    void exited.then(() => {
      entry.dead = true
      for (const p of entry.pending.values()) p.reject(new Error("ACP agent exited"))
      entry.pending.clear()
      if (sessions.get(sessionId) === entry) sessions.delete(sessionId)
    })
    attach(entry, sessionId)

    const saved = await store.load(sessionId)
    if (saved?.activeTurnId) {
      // Previous runtime recorded an in-flight turn it never finished.
      try { await options.onOrphanedTurn?.(sessionId, saved.activeTurnId) } catch { /* best-effort */ }
    }

    // ACP handshake.
    await rpc(entry, "initialize", {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "nova", version: "1.0.0" },
    })

    const sessionCwd = cwd ?? options.cwd ?? process.cwd()
    if (saved?.nativeThread) {
      try {
        await rpc(entry, "session/load", { sessionId: saved.nativeThread, cwd: sessionCwd, mcpServers })
        entry.acpSessionId = saved.nativeThread
        entry.thread = saved.thread
      } catch {
        // Load failed — start a fresh session below.
      }
    }
    if (!entry.acpSessionId) {
      const created = await rpc(entry, "session/new", { cwd: sessionCwd, mcpServers }) as { sessionId?: string }
      entry.acpSessionId = created.sessionId
      entry.thread = randomUUID()
      emit({ type: "thread", id: entry.thread })
      await store.save(sessionId, {
        thread: entry.thread, nativeThread: entry.acpSessionId,
        status: "active", updatedAt: new Date().toISOString(),
      }).catch(() => undefined)
    }
    touch(sessionId, entry)
    return entry
  }

  return {
    async close() {
      await Promise.all([...sessions.keys()].map(closeEntry))
    },

    async turn(
      sessionId: string,
      input: { content: string; model?: string; runId?: string; signal?: AbortSignal; cwd?: string },
      emit: (e: CodexSessionEvent) => void,
    ): Promise<"completed" | "interrupted" | "failed"> {
      const entry = await entryFor(sessionId, emit, input.cwd)
      if (entry.busy) throw new Error("Session already has an active turn")
      entry.busy = true
      entry.runId = input.runId
      let reason: "completed" | "interrupted" | "failed" = "failed"
      // Cursor: provider-scoped id (NOT the runId) — reconcileOrphanedTurn
      // excludes activeTurnId from its sweep, matching the codex contract.
      const cursor = randomUUID()
      await store.save(sessionId, {
        thread: entry.thread, nativeThread: entry.acpSessionId,
        status: "turn", activeTurnId: cursor, updatedAt: new Date().toISOString(),
      }).catch(() => undefined)
      const finish = async (value: "completed" | "interrupted" | "failed") => {
        reason = value
        await store.save(sessionId, {
          thread: entry.thread, nativeThread: entry.acpSessionId,
          status: value, updatedAt: new Date().toISOString(),
        }).catch(() => undefined)
      }

      try {
        const promptPromise = rpc(entry, "session/prompt", {
          sessionId: entry.acpSessionId,
          prompt: [{ type: "text", text: input.content }],
        }).then((result) => ({ ok: true as const, result }))
          .catch((error: unknown) => ({ ok: false as const, error }))

        const timeout = setTimeout(() => {
          try { entry.child.kill("SIGTERM") } catch { /* gone */ }
        }, turnTimeoutMs)
        timeout.unref?.()
        const onAbort = () => { try { entry.child.kill("SIGTERM") } catch { /* gone */ } }
        input.signal?.addEventListener("abort", onAbort, { once: true })

        try {
          // Race the prompt response against process death (pending rpc
          // rejects on exit, so promptPromise resolves either way).
          const outcome = await promptPromise
          if (!outcome.ok) {
            reason = input.signal?.aborted || entry.dead ? "interrupted" : "failed"
            if (reason === "interrupted") {
              emit({ type: "status", phase: "provider", message: "Agent process ended — session preserved; send another message to resume" })
            } else {
              emit({ type: "status", phase: "provider", message: `Agent error: ${outcome.error instanceof Error ? outcome.error.message : String(outcome.error)}`.slice(0, 300) })
            }
          } else {
            const stopReason = String((outcome.result as Record<string, unknown>)?.stopReason ?? "end_turn")
            reason = stopReason === "cancelled" ? "interrupted" : "completed"
          }
        } finally {
          clearTimeout(timeout)
          input.signal?.removeEventListener("abort", onAbort)
        }
        emit({ type: "finish", reason })
        await finish(reason)
        return reason
      } finally {
        entry.busy = false
        entry.emit = undefined
        entry.runId = undefined
        touch(sessionId, entry)
      }
    },
  }
}
