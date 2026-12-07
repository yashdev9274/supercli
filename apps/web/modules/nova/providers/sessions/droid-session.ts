import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"

import { issueGatewayGrant } from "../../gateway/token"
import { requestAgentToolApproval } from "../agent-interactions"
import { MCP_STDIO_BRIDGE } from "./acp-session"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"
import { workspaceGitHubEnv } from "./workspace-env"

/**
 * Web-lane Factory Droid provider sessions.
 *
 * Protocol: `droid exec --input-format stream-jsonrpc --output-format
 * stream-jsonrpc` speaks a daemon-compatible JSON-RPC envelope over stdio:
 *   → {jsonrpc, factoryApiVersion, factoryProtocolVersion, type:"request",
 *      id, method:"droid.*", params}
 *   ← {type:"response", id, result|error}
 *   ← {type:"notification", method:"droid.session_notification",
 *      params:{sessionId?, notification:{type, ...}}}
 *   ← agent→client requests (type:"request" + method) — permission prompts.
 *
 * Verified live against droid 0.156.2: initialize_session returns
 * {sessionId, settings, availableModels}; add_user_message starts a turn;
 * agent_turn_completed ends it. Full inference requires a Factory login
 * (~/.factory credentials or FACTORY_API_KEY) — handshake verified without.
 */

export type DroidSessionOptions = {
  command?: string
  args?: string[]
  env?: Record<string, string | undefined>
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
const FACTORY_API_VERSION = "1.0.0"
// Match the protocol version the installed droid advertises; bump together.
const FACTORY_PROTOCOL_VERSION = "1.88.0"

type Entry = {
  child: ChildProcess
  dead: boolean
  exited: Promise<void>
  droidSessionId?: string // provider session id (nativeThread)
  thread?: string         // our stable uuid
  modelId?: string
  nextId: number
  pending: Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>
  buffer: string
  busy: boolean
  idle?: ReturnType<typeof setTimeout>
  /** Resolves when the in-flight turn's agent_turn_completed arrives. */
  turnDone?: { resolve: (reason: string) => void }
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

function envelope(type: string, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    factoryApiVersion: FACTORY_API_VERSION,
    factoryProtocolVersion: FACTORY_PROTOCOL_VERSION,
    type,
    ...extra,
  }
}

export function createDroidSessionManager(options: DroidSessionOptions) {
  const sessions = new Map<string, Entry>()
  const store = options.store ?? { load: async () => null, save: async () => {} }
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS
  const turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS
  const command = options.command ?? process.env.DROID_BIN ?? "droid"
  const args = options.args ?? ["exec", "--input-format", "stream-jsonrpc", "--output-format", "stream-jsonrpc"]

  function send(entry: Entry, message: Record<string, unknown>) {
    try { entry.child.stdin?.write(`${JSON.stringify(message)}\n`) } catch { /* gone */ }
  }

  function rpc(entry: Entry, method: string, params: unknown): Promise<unknown> {
    const id = String(entry.nextId++)
    return new Promise((resolve, reject) => {
      entry.pending.set(id, { resolve, reject })
      send(entry, envelope("request", { id, method, params }))
    })
  }

  function respond(entry: Entry, id: unknown, result: unknown) {
    send(entry, envelope("response", { id: String(id), result }))
  }
  function respondError(entry: Entry, id: unknown, message: string) {
    send(entry, envelope("response", { id: String(id), error: { code: -32601, message } }))
  }

  /** Pick the option whose value best matches allow/deny semantics. */
  function pickOption(options2: Array<Record<string, unknown>>, allow: boolean): string | null {
    const values = options2.map((o) => String(o.value ?? ""))
    const pattern = allow ? /proceed|allow|accept|yes/i : /reject|deny|cancel|no/i
    return values.find((v) => pattern.test(v)) ?? (allow ? values[0] : values[values.length - 1]) ?? null
  }

  /** Agent→client requests (permission prompts, user questions). */
  async function onAgentRequest(sessionId: string, entry: Entry, id: unknown, method: string, params: Record<string, unknown>) {
    const emit = entry.emit ?? (() => undefined)
    if (method === "droid.request_permission") {
      const toolUses = Array.isArray(params.toolUses) ? params.toolUses as Array<Record<string, unknown>> : []
      const first = (toolUses[0]?.toolUse ?? toolUses[0] ?? {}) as Record<string, unknown>
      const title = String(first.name ?? first.title ?? "tool")
      const choices = Array.isArray(params.options) ? params.options as Array<Record<string, unknown>> : []
      emit({ type: "status", phase: "approval", message: `Approval requested: ${title}`.slice(0, 300) })
      const decision = await requestAgentToolApproval({
        sessionId,
        runId: entry.runId ?? randomUUID(),
        surfaceId: null,
        key: `droid:${sessionId}:${String(id)}`,
        toolName: `droid/${title}`.slice(0, 200),
        args: { toolUses },
        onActivity: (activity) => emit({ type: "interaction", activity }),
      }).catch((): { approved: boolean; pending?: boolean } => ({ approved: false }))
      const selected = pickOption(choices, decision.approved)
      respond(entry, id, { selectedOption: selected ?? (decision.approved ? "proceed_once" : "reject") })
      return
    }
    if (method === "droid.ask_user") {
      // No interactive channel on this lane — decline politely.
      respond(entry, id, { cancelled: true })
      return
    }
    respondError(entry, id, `Method not found: ${method}`)
  }

  function handleMessage(entry: Entry, sessionId: string, msg: Record<string, unknown>) {
    const emit = entry.emit ?? (() => undefined)
    const type = String(msg.type ?? "")
    // Response to a client→agent request.
    if (type === "response") {
      const pending = entry.pending.get(String(msg.id))
      if (pending) {
        entry.pending.delete(String(msg.id))
        if (msg.error) pending.reject(new Error(String((msg.error as { message?: string }).message ?? "droid error")))
        else pending.resolve(msg.result)
      }
      return
    }
    // Agent→client request (type:"request" + method + id).
    if (type === "request" && msg.method) {
      void onAgentRequest(sessionId, entry, msg.id, String(msg.method), (msg.params ?? {}) as Record<string, unknown>)
      return
    }
    if (type !== "notification" || msg.method !== "droid.session_notification") return
    const params = (msg.params ?? {}) as Record<string, unknown>
    const notification = (params.notification ?? {}) as Record<string, unknown>
    const kind = String(notification.type ?? "")
    const nSessionId = String(params.sessionId ?? notification.sessionId ?? "")
    if (nSessionId && nSessionId !== entry.droidSessionId && entry.droidSessionId) return

    switch (kind) {
      case "assistant_text_delta": {
        const text = String(notification.textDelta ?? "")
        if (text) emit({ type: "text", content: text })
        break
      }
      case "thinking_text_delta": {
        const text = String(notification.textDelta ?? notification.thinkingDelta ?? "")
        if (text) emit({ type: "status", phase: "reasoning", message: text.slice(0, 300) })
        break
      }
      case "tool_call": {
        const toolUse = (notification.toolUse ?? {}) as Record<string, unknown>
        emit({ type: "status", phase: "tool", message: `Tool · ${String(toolUse.name ?? "call")}`.slice(0, 300) })
        break
      }
      case "tool_result": {
        const toolUse = (notification.toolUse ?? notification.result ?? {}) as Record<string, unknown>
        const failed = notification.isError === true || notification.status === "failed"
        emit({ type: "status", phase: "tool-result", message: `${failed ? "Failed" : "Done"} · ${String(toolUse.name ?? "")}`.slice(0, 300) })
        break
      }
      case "error": {
        const message = String(notification.message ?? "droid error")
        emit({ type: "status", phase: "provider", message: message.slice(0, 300) })
        break
      }
      case "agent_turn_completed": {
        entry.turnDone?.resolve(String(notification.reason ?? "success"))
        break
      }
      default:
        break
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

  async function entryFor(sessionId: string, model: string | undefined, emit: (e: CodexSessionEvent) => void, cwd?: string): Promise<Entry> {
    const existing = sessions.get(sessionId)
    if (existing && !existing.dead && existing.modelId === model) {
      existing.emit = emit
      touch(sessionId, existing)
      return existing
    }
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
          env: {},
        }]
      : []

    const child = spawn(command, args, {
      env: { ...process.env, ...options.env, ...workspaceGitHubEnv(cwd) },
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
      pending: new Map(), buffer: "", busy: false, emit, modelId: model,
    }
    sessions.set(sessionId, entry)
    void exited.then(() => {
      entry.dead = true
      for (const p of entry.pending.values()) p.reject(new Error("droid exited"))
      entry.pending.clear()
      entry.turnDone?.resolve("interrupted")
      if (sessions.get(sessionId) === entry) sessions.delete(sessionId)
    })
    attach(entry, sessionId)

    const saved = await store.load(sessionId)
    if (saved?.activeTurnId) {
      try { await options.onOrphanedTurn?.(sessionId, saved.activeTurnId) } catch { /* best-effort */ }
    }

    const sessionCwd = cwd ?? options.cwd ?? process.cwd()
    const initParams: Record<string, unknown> = {
      machineId: "local",
      cwd: sessionCwd,
      mcpServers,
      interactionMode: "auto",
      autonomyLevel: "low",
    }
    if (model) initParams.modelId = model
    if (saved?.nativeThread) initParams.sessionId = saved.nativeThread

    const initialized = await rpc(entry, "droid.initialize_session", initParams) as {
      sessionId?: string
      session?: { messages?: unknown[] }
    }
    entry.droidSessionId = initialized.sessionId ?? saved?.nativeThread
    entry.thread = saved?.thread ?? randomUUID()
    if (!saved?.thread) emit({ type: "thread", id: entry.thread })
    await store.save(sessionId, {
      thread: entry.thread, nativeThread: entry.droidSessionId,
      status: "active", updatedAt: new Date().toISOString(),
    }).catch(() => undefined)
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
      const model = input.model?.trim() || undefined
      const entry = await entryFor(sessionId, model, emit, input.cwd)
      if (entry.busy) throw new Error("Session already has an active turn")
      entry.busy = true
      entry.runId = input.runId
      let reason: "completed" | "interrupted" | "failed" = "failed"
      const cursor = randomUUID()
      await store.save(sessionId, {
        thread: entry.thread, nativeThread: entry.droidSessionId,
        status: "turn", activeTurnId: cursor, updatedAt: new Date().toISOString(),
      }).catch(() => undefined)
      const finish = async (value: "completed" | "interrupted" | "failed") => {
        reason = value
        await store.save(sessionId, {
          thread: entry.thread, nativeThread: entry.droidSessionId,
          status: value, updatedAt: new Date().toISOString(),
        }).catch(() => undefined)
      }

      try {
        const turnDone = new Promise<string>((resolve) => { entry.turnDone = { resolve } })
        const promptPromise = rpc(entry, "droid.add_user_message", { text: input.content })
          .then(() => ({ ok: true as const }))
          .catch((error: unknown) => ({ ok: false as const, error }))

        const timeout = setTimeout(() => {
          try { entry.child.kill("SIGTERM") } catch { /* gone */ }
        }, turnTimeoutMs)
        timeout.unref?.()
        const onAbort = () => {
          // Graceful interrupt first; SIGTERM backstop via the timeout path
          // is unnecessary — abort means stop now.
          rpc(entry, "droid.interrupt_session", {}).catch(() => undefined)
          setTimeout(() => { try { entry.child.kill("SIGTERM") } catch { /* gone */ } }, 2_000).unref()
        }
        input.signal?.addEventListener("abort", onAbort, { once: true })

        try {
          const promptOutcome = await promptPromise
          if (!promptOutcome.ok) {
            reason = input.signal?.aborted || entry.dead ? "interrupted" : "failed"
            if (reason === "interrupted") {
              emit({ type: "status", phase: "provider", message: "Agent process ended — session preserved; send another message to resume" })
            } else {
              emit({ type: "status", phase: "provider", message: `Agent error: ${promptOutcome.error instanceof Error ? promptOutcome.error.message : String(promptOutcome.error)}`.slice(0, 300) })
            }
          } else {
            const doneReason = await Promise.race([
              turnDone,
              new Promise<string>((resolve) => {
                const check = () => (entry.dead ? resolve("interrupted") : setTimeout(check, 100))
                check()
              }),
            ])
            if (doneReason === "error") reason = "failed"
            else if (doneReason === "cancelled" || doneReason === "permission_rejected" || doneReason === "interrupted" || input.signal?.aborted) reason = "interrupted"
            else reason = "completed"
          }
        } finally {
          clearTimeout(timeout)
          input.signal?.removeEventListener("abort", onAbort)
          entry.turnDone = undefined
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
