import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"

import { issueGatewayGrant } from "../../gateway/token"
import { requestAgentToolApproval } from "../agent-interactions"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"
import { workspaceGitHubEnv } from "./workspace-env"

/**
 * Web-lane Claude Code provider sessions (Phase 4). Persistent per-session
 * `claude` processes in stream-json mode — the Claude counterpart of
 * codex-app-server.ts.
 *
 * Protocol (verified against claude 2.1.x):
 *   stdin  ← {"type":"user","message":{"role":"user","content":[{"type":"text","text":...}]}}
 *   stdout → system/init (session_id), assistant (content blocks),
 *            user (tool_result), result (one per turn), control_request
 *            (can_use_tool permission prompts → control_response).
 *
 * Auth: CLAUDE_CODE_OAUTH_TOKEN (setup token) or ANTHROPIC_API_KEY injected
 * per process. Tools: the Nova Agent Gateway grant is injected via
 * --mcp-config; user MCP/settings sources are disabled for determinism.
 */

export type ClaudeSessionTokens = {
  /** Long-lived setup token → CLAUDE_CODE_OAUTH_TOKEN. */
  oauthToken?: string
  /** BYOK fallback → ANTHROPIC_API_KEY. */
  apiKey?: string
}

export type ClaudeSessionOptions = {
  getTokens: (sessionId: string) => Promise<ClaudeSessionTokens | null>
  getUserId: (sessionId: string) => Promise<string | null>
  gatewayOrigin: string
  store?: CodexSessionStore
  claudeBin?: string
  idleMs?: number
  turnTimeoutMs?: number
  /**
   * Fired when a fresh provider process finds a persisted in-flight turn
   * (activeTurnId) — the previous runtime died mid-turn. The callback
   * reconciles orphaned run records; the native thread resumes via
   * --resume on the next turn.
   */
  onOrphanedTurn?: (sessionId: string, activeRunId?: string) => Promise<void> | void
}

const DEFAULT_IDLE_MS = 10 * 60_000
const DEFAULT_TURN_TIMEOUT_MS = 180_000

type Entry = {
  child: ChildProcess
  dead: boolean
  exited: Promise<void>
  sessionId?: string   // claude session_id (nativeThread)
  thread?: string      // our stable uuid
  busy: boolean
  idle?: ReturnType<typeof setTimeout>
  buffer: string
  queue: Array<Record<string, unknown>>
  waiter: ((event: Record<string, unknown> | null) => void) | null
}

function spawnClaude(
  bin: string,
  args: string[],
  env: Record<string, string | undefined>,
  cwd?: string,
): { child: ChildProcess; exited: Promise<void> } {
  const child = spawn(bin, args, {
    env: { ...process.env, ...env },
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
  })
  child.stderr?.resume()
  const exited = new Promise<void>((resolve) => {
    child.on("exit", () => resolve())
    child.on("error", () => resolve())
  })
  return { child, exited }
}

function gatewayOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_BASE_URL
    || process.env.BETTER_AUTH_URL
    || process.env.NEXT_PUBLIC_APP_URL
    || process.env.NEXT_PUBLIC_BETTER_AUTH_URL
    || "http://localhost:3000"
  return raw.replace(/\/+$/, "")
}

/** control_response for a can_use_tool request. */
function permissionResponse(requestId: string, behavior: "allow" | "deny", message?: string, updatedInput?: unknown) {
  return JSON.stringify({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: requestId,
      response: behavior === "allow"
        ? { behavior: "allow", ...(updatedInput !== undefined ? { updatedInput } : {}) }
        : { behavior: "deny", ...(message ? { message } : {}) },
    },
  })
}

/** Decline any control request we don't handle. */
function controlDecline(requestId: string) {
  return JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response: { behavior: "deny", message: "Not supported in Nova agent sessions" } },
  })
}

export function createClaudeSessionManager(options: ClaudeSessionOptions) {
  const sessions = new Map<string, Entry>()
  const models = new Map<string, string>()
  const store = options.store ?? { load: async () => null, save: async () => {} }
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS
  const turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS
  const claudeBin = options.claudeBin ?? process.env.CLAUDE_BIN ?? "claude"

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

  function emitEvent(entry: Entry, event: Record<string, unknown>) {
    if (entry.waiter) {
      const waiter = entry.waiter
      entry.waiter = null
      waiter(event)
    } else {
      entry.queue.push(event)
    }
  }

  /** Route one stdout JSONL event to the current turn's consumers. */
  function dispatchLine(entry: Entry, line: string) {
    let event: Record<string, unknown>
    try { event = JSON.parse(line) as Record<string, unknown> } catch { return }
    if (typeof event.type !== "string") return
    emitEvent(entry, event)
  }

  async function entryFor(sessionId: string, cwd?: string): Promise<Entry> {
    const existing = sessions.get(sessionId)
    if (existing && !existing.dead) { touch(sessionId, existing); return existing }
    if (existing) {
      sessions.delete(sessionId)
      if (existing.idle) clearTimeout(existing.idle)
      try { existing.child.kill("SIGKILL") } catch { /* gone */ }
    }

    const tokens = await options.getTokens(sessionId)
    if (!tokens || (!tokens.oauthToken && !tokens.apiKey)) {
      throw new Error("Claude Code requires a connected Claude subscription or API key")
    }
    const saved = await store.load(sessionId)
    if (saved?.activeTurnId) {
      // Previous runtime recorded an in-flight turn it never finished.
      try { await options.onOrphanedTurn?.(sessionId, saved.activeTurnId) } catch { /* best-effort */ }
    }
    const userId = await options.getUserId(sessionId)
    const grant = userId ? issueGatewayGrant({ sessionId, userId }) : null
    const gatewayUrl = grant ? `${options.gatewayOrigin ?? gatewayOrigin()}/api/nova/gateway?grant=${encodeURIComponent(grant)}` : undefined
    const model = models.get(sessionId)

    const args = [
      "-p",
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--verbose",
      "--strict-mcp-config",
      "--mcp-config", JSON.stringify({ mcpServers: gatewayUrl ? { nova: { type: "http", url: gatewayUrl } } : {} }),
      "--setting-sources", "",
      "--permission-mode", "manual",
      "--allowedTools", "mcp__nova__*",
      ...(model ? ["--model", model] : []),
      ...(saved?.nativeThread ? ["--resume", saved.nativeThread] : []),
    ]
    const env: Record<string, string | undefined> = {
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      ...(tokens.oauthToken ? { CLAUDE_CODE_OAUTH_TOKEN: tokens.oauthToken } : {}),
      ...(tokens.apiKey ? { ANTHROPIC_API_KEY: tokens.apiKey } : {}),
      ...workspaceGitHubEnv(cwd),
    }
    const { child, exited } = spawnClaude(claudeBin, args, env, cwd)

    const entry: Entry = {
      child, dead: false, exited, busy: false, buffer: "",
      queue: [], waiter: null,
      sessionId: saved?.nativeThread, thread: saved?.thread,
    }
    sessions.set(sessionId, entry)
    void exited.then(() => {
      entry.dead = true
      if (sessions.get(sessionId) === entry) sessions.delete(sessionId)
    })
    child.stdout?.setEncoding("utf8")
    child.stdout?.on("data", (chunk: string) => {
      entry.buffer += chunk
      let idx: number
      while ((idx = entry.buffer.indexOf("\n")) >= 0) {
        const line = entry.buffer.slice(0, idx).trim()
        entry.buffer = entry.buffer.slice(idx + 1)
        if (line) dispatchLine(entry, line)
      }
    })
    touch(sessionId, entry)
    return entry
  }

  /** Consume stdout events until the process exits or the signal aborts.
   *  Events queued while no consumer was attached are drained first. */
  function nextEvent(entry: Entry, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
    const queued = entry.queue.shift()
    if (queued) return Promise.resolve(queued)
    if (entry.dead) return Promise.resolve(null)
    return new Promise((resolve) => {
      const onAbort = () => {
        if (entry.waiter === finish) entry.waiter = null
        resolve(null)
      }
      const finish = (event: Record<string, unknown> | null) => {
        signal?.removeEventListener("abort", onAbort)
        resolve(event)
      }
      entry.waiter = finish
      signal?.addEventListener("abort", onAbort, { once: true })
      void entry.exited.then(() => {
        if (entry.waiter === finish) entry.waiter = null
        // Flush anything buffered before exit, then null.
        const rest = entry.queue.shift()
        finish(rest ?? null)
      })
    })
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
      // --model is a spawn-time flag; a model change respawns the process.
      // Resumed native sessions keep their original model regardless.
      if (input.model && input.model !== models.get(sessionId)) {
        models.set(sessionId, input.model)
        await closeEntry(sessionId)
      }
      const entry = await entryFor(sessionId, input.cwd)
      if (entry.busy) throw new Error("Session already has an active turn")
      entry.busy = true
      let reason: "completed" | "interrupted" | "failed" = "failed"
      // Cursor: mark an in-flight turn so a runtime restart can reconcile
      // orphaned runs. Deliberately NOT the runId — reconcileOrphanedTurn
      // treats activeTurnId as a provider-scoped id and excludes it from the
      // sweep (same contract as the codex lane's turn id).
      const cursor = randomUUID()
      await store.save(sessionId, {
        thread: entry.thread, nativeThread: entry.sessionId,
        status: "turn", activeTurnId: cursor, updatedAt: new Date().toISOString(),
      }).catch(() => undefined)

      const finish = async (value: "completed" | "interrupted" | "failed") => {
        reason = value
        await store.save(sessionId, {
          thread: entry.thread, nativeThread: entry.sessionId,
          status: value, updatedAt: new Date().toISOString(),
        }).catch(() => undefined)
      }

      try {
        entry.child.stdin?.write(`${JSON.stringify({
          type: "user",
          message: { role: "user", content: [{ type: "text", text: input.content }] },
        })}\n`)

        const timeout = setTimeout(() => {
          try { entry.child.kill("SIGTERM") } catch { /* gone */ }
        }, turnTimeoutMs)
        timeout.unref?.()
        const onAbort = () => { try { entry.child.kill("SIGTERM") } catch { /* gone */ } }
        input.signal?.addEventListener("abort", onAbort, { once: true })

        try {
          for (;;) {
            const event = await nextEvent(entry, input.signal)
            if (!event) {
              // stdin closed / process exited / aborted.
              reason = input.signal?.aborted ? "interrupted" : entry.dead ? "interrupted" : "failed"
              if (reason === "interrupted") emit({ type: "status", phase: "provider", message: "Claude process ended — thread preserved; send another message to resume" })
              break
            }
            const type = event.type as string
            if (type === "system" && event.subtype === "init") {
              const sid = event.session_id
              if (typeof sid === "string" && sid && sid !== entry.sessionId) {
                entry.sessionId = sid
                entry.thread ??= randomUUID()
                emit({ type: "thread", id: entry.thread })
                await store.save(sessionId, {
                  thread: entry.thread, nativeThread: entry.sessionId,
                  status: "active", updatedAt: new Date().toISOString(),
                }).catch(() => undefined)
              }
              continue
            }
            if (type === "assistant") {
              const message = event.message as { content?: Array<Record<string, unknown>> } | undefined
              for (const block of message?.content ?? []) {
                if (block.type === "text" && typeof block.text === "string" && block.text) {
                  emit({ type: "text", content: block.text })
                } else if (block.type === "tool_use") {
                  emit({ type: "status", phase: "tool", message: `Claude · ${String(block.name ?? "tool")}`.slice(0, 300) })
                } else if (block.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
                  emit({ type: "status", phase: "reasoning", message: block.thinking.slice(0, 300) })
                }
              }
              continue
            }
            if (type === "user") {
              const message = event.message as { content?: Array<Record<string, unknown>> } | undefined
              for (const block of message?.content ?? []) {
                if (block.type === "tool_result") {
                  const preview = typeof block.content === "string"
                    ? block.content
                    : JSON.stringify(block.content ?? "")
                  emit({ type: "status", phase: "tool-result", message: preview.slice(0, 300) })
                }
              }
              continue
            }
            if (type === "control_request") {
              // Permission prompt → durable Nova approval queue.
              const requestId = String(event.request_id ?? "")
              const request = event.request as Record<string, unknown> | undefined
              if (request?.subtype === "can_use_tool") {
                const toolName = String(request.tool_name ?? "tool")
                const toolInput = (request.input ?? {}) as Record<string, unknown>
                emit({ type: "status", phase: "approval", message: `Claude requested ${toolName}`.slice(0, 300) })
                const decision = await requestAgentToolApproval({
                  sessionId,
                  runId: input.runId ?? cursor,
                  surfaceId: null,
                  key: `claude:${requestId}`,
                  toolName: `claude/${toolName}`,
                  args: { input: toolInput },
                  signal: input.signal,
                  onActivity: (activity) => emit({ type: "interaction", activity }),
                }).catch((): { approved: boolean; pending?: boolean } => ({ approved: false }))
                const response = decision.approved
                  ? permissionResponse(requestId, "allow")
                  : permissionResponse(requestId, "deny", decision.pending ? "Approval is still pending in Nova" : "Denied in Nova")
                try { entry.child.stdin?.write(`${response}\n`) } catch { /* gone */ }
              } else {
                try { entry.child.stdin?.write(`${controlDecline(requestId)}\n`) } catch { /* gone */ }
              }
              continue
            }
            if (type === "result") {
              const isError = event.is_error === true || typeof event.subtype === "string" && event.subtype.startsWith("error")
              reason = isError ? "failed" : "completed"
              break
            }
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
        touch(sessionId, entry)
      }
    },
  }
}

export function wiredClaudeOrigin() {
  return gatewayOrigin()
}
