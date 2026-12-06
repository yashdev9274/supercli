import { randomUUID } from "node:crypto"

import { issueGatewayGrant } from "../../gateway/token"
import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

/**
 * Web-lane Cursor Cloud Agent provider sessions (remote-job transport).
 *
 * Cursor's Cloud Agents API v1 is durable-agent + per-prompt-run:
 *   first turn  → POST /v1/agents            {prompt, model?, mcpServers?}
 *   follow-ups  → POST /v1/agents/{id}/runs  {prompt}
 *   stream      → GET  /v1/agents/{id}/runs/{runId}/stream  (SSE)
 *   cancel      → POST /v1/agents/{id}/runs/{runId}/cancel
 *
 * The durable agent id is persisted as nativeThread, so Nova sessions map
 * 1:1 onto Cursor agents across turns and restarts. Nova's gateway MCP
 * server is injected as an inline http MCP server (grant in the URL).
 * Cursor has no server→client approval channel — tool approvals are
 * unsupported on this lane (see agentCapabilities in integrations.ts).
 */

const CURSOR_API = "https://api.cursor.com/v1"

export type CursorSessionOptions = {
  getApiKey: (sessionId: string) => Promise<string | null>
  getUserId: (sessionId: string) => Promise<string | null>
  gatewayOrigin: string
  store?: CodexSessionStore
  turnTimeoutMs?: number
  onOrphanedTurn?: (sessionId: string, activeRunId?: string) => Promise<void> | void
  /** Optional repo/env targeting forwarded to agent create. */
  agentTarget?: (sessionId: string) => Promise<Record<string, unknown>>
  fetchImpl?: typeof fetch
}

type Entry = {
  agentId?: string // durable cursor agent id (bc-…)
  thread?: string
  busy: boolean
}

const DEFAULT_TURN_TIMEOUT_MS = 30 * 60_000

function gatewayOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_BASE_URL
    || process.env.BETTER_AUTH_URL
    || process.env.NEXT_PUBLIC_APP_URL
    || process.env.NEXT_PUBLIC_BETTER_AUTH_URL
    || "http://localhost:3000"
  return raw.replace(/\/+$/, "")
}

async function* readSse(response: Response, signal?: AbortSignal): AsyncGenerator<[string, Record<string, unknown>]> {
  if (!response.body) throw new Error("Cursor returned no stream")
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let event = "message"
  let data = ""
  const flush = async function* () {
    if (!data) return
    try { yield [event, JSON.parse(data) as Record<string, unknown>] as [string, Record<string, unknown>] } catch { /* non-JSON */ }
    event = "message"
    data = ""
  }
  while (true) {
    if (signal?.aborted) { await reader.cancel(); return }
    const next = await reader.read()
    if (next.done) break
    buffer += decoder.decode(next.value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const raw of lines) {
      const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
      if (line.startsWith("event:")) event = line.slice(6).trim()
      else if (line.startsWith("data:")) data += line.slice(5).trim()
      else if (!line.trim()) yield* flush()
    }
  }
  if (buffer.trim()) {
    for (const raw of buffer.split("\n")) {
      if (raw.startsWith("event:")) event = raw.slice(6).trim()
      else if (raw.startsWith("data:")) data += raw.slice(5).trim()
    }
    yield* flush()
  }
}

export function createCursorSessionManager(options: CursorSessionOptions) {
  const sessions = new Map<string, Entry>()
  const store = options.store ?? { load: async () => null, save: async () => {} }
  const turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? fetch

  async function api(entry: { apiKey: string }, method: string, path: string, body?: unknown, signal?: AbortSignal) {
    const response = await fetchImpl(`${CURSOR_API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${entry.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
    return response
  }

  async function entryFor(sessionId: string): Promise<{ entry: Entry; apiKey: string }> {
    const apiKey = await options.getApiKey(sessionId)
    if (!apiKey) throw new Error("Cursor provider is not connected — add a Cursor API key in Settings → Models")
    const existing = sessions.get(sessionId)
    if (existing) return { entry: existing, apiKey }
    const entry: Entry = { busy: false }
    sessions.set(sessionId, entry)
    return { entry, apiKey }
  }

  return {
    async close() {
      sessions.clear()
    },

    async turn(
      sessionId: string,
      input: { content: string; model?: string; runId?: string; signal?: AbortSignal },
      emit: (e: CodexSessionEvent) => void,
    ): Promise<"completed" | "interrupted" | "failed"> {
      let entry: Entry
      let apiKey: string
      try {
        ;({ entry, apiKey } = await entryFor(sessionId))
      } catch (error) {
        emit({ type: "status", phase: "provider", message: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
        emit({ type: "finish", reason: "failed" })
        return "failed"
      }
      if (entry.busy) throw new Error("Session already has an active turn")
      entry.busy = true
      let reason: "completed" | "interrupted" | "failed" = "failed"
      const cursor = randomUUID()
      const saved = await store.load(sessionId)
      if (saved?.activeTurnId) {
        try { await options.onOrphanedTurn?.(sessionId, saved.activeTurnId) } catch { /* best-effort */ }
      }
      await store.save(sessionId, {
        thread: entry.thread ?? saved?.thread, nativeThread: entry.agentId ?? saved?.nativeThread,
        status: "turn", activeTurnId: cursor, updatedAt: new Date().toISOString(),
      }).catch(() => undefined)
      const finish = async (value: "completed" | "interrupted" | "failed") => {
        reason = value
        await store.save(sessionId, {
          thread: entry.thread, nativeThread: entry.agentId,
          status: value, updatedAt: new Date().toISOString(),
        }).catch(() => undefined)
      }

      const auth = { apiKey }
      try {
        // Resolve the durable agent: reuse the persisted id, else create.
        entry.thread ??= saved?.thread
        if (!entry.agentId) entry.agentId = saved?.nativeThread
        let runId: string | undefined
        if (entry.agentId) {
          const followUp = await api(auth, "POST", `/agents/${encodeURIComponent(entry.agentId)}/runs`, { prompt: { text: input.content } }, input.signal)
          if (followUp.status === 404 || followUp.status === 409) {
            // Agent gone or busy-terminal — fall through to a fresh agent.
            entry.agentId = undefined
          } else if (followUp.ok) {
            const body = await followUp.json() as { run?: { id?: string } }
            runId = body.run?.id
          } else {
            const detail = await followUp.text().catch(() => "")
            throw new Error(`Cursor follow-up returned HTTP ${followUp.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`)
          }
        }
        if (!runId) {
          const userId = await options.getUserId(sessionId)
          const grant = userId ? issueGatewayGrant({ sessionId, userId }) : null
          const origin = options.gatewayOrigin ?? gatewayOrigin()
          const gatewayUrl = grant ? `${origin}/api/nova/gateway?grant=${encodeURIComponent(grant)}` : undefined
          const createBody: Record<string, unknown> = {
            prompt: { text: input.content },
            ...(input.model ? { model: { id: input.model } } : {}),
            ...(gatewayUrl ? { mcpServers: [{ name: "nova", type: "http", url: gatewayUrl }] } : {}),
            ...(options.agentTarget ? await options.agentTarget(sessionId).catch(() => ({})) : {}),
          }
          const create = await api(auth, "POST", "/agents", createBody, input.signal)
          if (!create.ok) {
            const detail = await create.text().catch(() => "")
            throw new Error(`Cursor agent create returned HTTP ${create.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`)
          }
          const created = await create.json() as { agent?: { id?: string }; run?: { id?: string } }
          entry.agentId = created.agent?.id
          runId = created.run?.id
          if (!entry.agentId || !runId) throw new Error("Cursor returned an invalid agent run")
          if (!entry.thread) {
            entry.thread = randomUUID()
            emit({ type: "thread", id: entry.thread })
          }
          await store.save(sessionId, {
            thread: entry.thread, nativeThread: entry.agentId,
            status: "active", updatedAt: new Date().toISOString(),
          }).catch(() => undefined)
        }
        if (!entry.agentId || !runId) throw new Error("Cursor returned an invalid agent run")

        const stream = await api(auth, "GET", `/agents/${encodeURIComponent(entry.agentId)}/runs/${encodeURIComponent(runId)}/stream`, undefined, input.signal)
        if (!stream.ok) throw new Error(`Cursor run stream returned HTTP ${stream.status}`)

        emit({ type: "status", phase: "running", message: "Cursor Cloud Agent is working" })
        const timeout = setTimeout(() => {
          api(auth, "POST", `/agents/${encodeURIComponent(entry.agentId!)}/runs/${encodeURIComponent(runId!)}/cancel`).catch(() => undefined)
        }, turnTimeoutMs)
        timeout.unref?.()
        const onAbort = () => {
          api(auth, "POST", `/agents/${encodeURIComponent(entry.agentId!)}/runs/${encodeURIComponent(runId!)}/cancel`).catch(() => undefined)
        }
        input.signal?.addEventListener("abort", onAbort, { once: true })

        try {
          let sawResult = false
          let sawError = false
          for await (const [event, data] of readSse(stream, input.signal)) {
            if (input.signal?.aborted) break
            if (event === "assistant" && typeof data.text === "string") {
              emit({ type: "text", content: data.text })
            } else if (event === "thinking" && typeof data.text === "string") {
              emit({ type: "status", phase: "reasoning", message: data.text.slice(0, 300) })
            } else if (event === "tool_call") {
              const status = String(data.status ?? "")
              const name = String(data.name ?? "tool")
              emit({ type: "status", phase: status === "completed" || status === "failed" ? "tool-result" : "tool", message: `${status === "failed" ? "Failed" : status === "completed" ? "Done" : "Tool"} · ${name}`.slice(0, 300) })
            } else if (event === "result") {
              sawResult = true
              if (typeof data.text === "string" && data.text) emit({ type: "text", content: data.text })
            } else if (event === "error") {
              sawError = true
              emit({ type: "status", phase: "provider", message: String(data.message ?? "Cursor run failed").slice(0, 300) })
            } else if (event === "done") {
              break
            }
          }
          if (input.signal?.aborted) reason = "interrupted"
          else if (sawError) reason = "failed"
          else reason = sawResult ? "completed" : "failed"
          if (reason === "failed" && !sawError) {
            emit({ type: "status", phase: "provider", message: "Cursor run ended without a result" })
          }
        } finally {
          clearTimeout(timeout)
          input.signal?.removeEventListener("abort", onAbort)
        }
        emit({ type: "finish", reason })
        await finish(reason)
        return reason
      } catch (error) {
        const aborted = input.signal?.aborted === true
        reason = aborted ? "interrupted" : "failed"
        if (!aborted) {
          emit({ type: "status", phase: "provider", message: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
        }
        emit({ type: "finish", reason })
        await finish(reason)
        return reason
      } finally {
        entry.busy = false
      }
    },
  }
}
