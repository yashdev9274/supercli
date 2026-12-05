import { randomUUID } from "node:crypto"

import type { CodexSessionEvent, CodexSessionStore } from "./codex-app-server"

/**
 * Web-lane Devin provider sessions (Devin API v3, poll transport).
 *
 * Devin sessions are durable and accept follow-up messages:
 *   first turn  → POST /v3/organizations/{org}/sessions          {prompt}
 *   follow-ups  → POST /v3/organizations/{org}/sessions/{id}/messages {message}
 *   poll        → GET  /v3/organizations/{org}/sessions/{id}      {status,status_detail}
 *   output      → GET  /v3/organizations/{org}/sessions/{id}/messages
 *
 * There is no SSE/stream endpoint — the manager polls status and the
 * message list, emitting new Devin-authored messages as text events.
 * Terminal statuses: exit (completed), error (failed), suspended
 * (interrupted — the session can be resumed by the next message).
 *
 * Credentials are server env vars: DEVIN_API_KEY + DEVIN_ORG_ID.
 */

const DEVIN_API = "https://api.devin.ai/v3"

export type DevinSessionOptions = {
  getCredentials: () => Promise<{ apiKey: string; orgId: string } | null>
  store?: CodexSessionStore
  pollMs?: number
  turnTimeoutMs?: number
  onOrphanedTurn?: (sessionId: string, activeRunId?: string) => Promise<void> | void
  fetchImpl?: typeof fetch
}

const DEFAULT_POLL_MS = 8_000
const DEFAULT_TURN_TIMEOUT_MS = 60 * 60_000

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

export function createDevinSessionManager(options: DevinSessionOptions) {
  const store = options.store ?? { load: async () => null, save: async () => {} }
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS
  const turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS
  const fetchImpl = options.fetchImpl ?? fetch
  // In-memory only: Devin owns durability; we just track the devin session id.
  const seenMessages = new Map<string, number>()

  async function api(auth: { apiKey: string }, method: string, path: string, body?: unknown, signal?: AbortSignal) {
    return fetchImpl(`${DEVIN_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${auth.apiKey}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  }

  function orgPath(auth: { apiKey: string; orgId: string }, suffix: string) {
    return `/organizations/${encodeURIComponent(auth.orgId)}/sessions${suffix}`
  }

  /** Pull new Devin-authored messages since the last poll. */
  async function drainMessages(auth: { apiKey: string; orgId: string }, devinId: string, emit: (e: CodexSessionEvent) => void, signal?: AbortSignal) {
    const response = await api(auth, "GET", orgPath(auth, `/${encodeURIComponent(devinId)}/messages`), undefined, signal)
    if (!response.ok) return
    const body = await response.json().catch(() => null) as { items?: unknown[]; messages?: unknown[] } | null
    const items = Array.isArray(body?.items) ? body.items : Array.isArray(body?.messages) ? body.messages : []
    const key = `${auth.orgId}:${devinId}`
    const seen = seenMessages.get(key) ?? 0
    let count = 0
    for (const raw of items.slice(0, Math.max(0, items.length - seen))) {
      const item = raw as Record<string, unknown>
      const role = String(item.role ?? item.type ?? item.author ?? "").toLowerCase()
      const text = typeof item.message === "string" ? item.message
        : typeof item.text === "string" ? item.text
        : typeof item.content === "string" ? item.content
        : ""
      // Only surface Devin's own output, not echoed user prompts.
      if (!text.trim()) continue
      if (/user|human|prompt/i.test(role)) continue
      emit({ type: "text", content: text })
      count++
    }
    if (items.length !== seen) seenMessages.set(key, items.length)
    void count
  }

  return {
    async close() {
      seenMessages.clear()
    },

    async turn(
      sessionId: string,
      input: { content: string; model?: string; runId?: string; signal?: AbortSignal },
      emit: (e: CodexSessionEvent) => void,
    ): Promise<"completed" | "interrupted" | "failed"> {
      const auth = await options.getCredentials()
      if (!auth) {
        emit({ type: "status", phase: "provider", message: "Devin is not configured — set DEVIN_API_KEY and DEVIN_ORG_ID on the server" })
        emit({ type: "finish", reason: "failed" })
        return "failed"
      }

      let reason: "completed" | "interrupted" | "failed" = "failed"
      const cursor = randomUUID()
      const saved = await store.load(sessionId)
      if (saved?.activeTurnId) {
        try { await options.onOrphanedTurn?.(sessionId, saved.activeTurnId) } catch { /* best-effort */ }
      }
      let devinId = saved?.nativeThread
      await store.save(sessionId, {
        thread: saved?.thread, nativeThread: devinId,
        status: "turn", activeTurnId: cursor, updatedAt: new Date().toISOString(),
      }).catch(() => undefined)
      const finish = async (value: "completed" | "interrupted" | "failed") => {
        reason = value
        await store.save(sessionId, {
          thread: saved?.thread, nativeThread: devinId,
          status: value, updatedAt: new Date().toISOString(),
        }).catch(() => undefined)
      }

      try {
        if (devinId) {
          const followUp = await api(auth, "POST", orgPath(auth, `/${encodeURIComponent(devinId)}/messages`), { message: input.content }, input.signal)
          if (!followUp.ok) {
            const detail = await followUp.text().catch(() => "")
            // A dead/expired session can't take messages — start a fresh one.
            if (followUp.status === 404 || followUp.status === 410) devinId = undefined
            else throw new Error(`Devin message returned HTTP ${followUp.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`)
          }
        }
        if (!devinId) {
          const create = await api(auth, "POST", orgPath(auth, ""), { prompt: input.content }, input.signal)
          if (!create.ok) {
            const detail = await create.text().catch(() => "")
            throw new Error(`Devin session create returned HTTP ${create.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`)
          }
          const created = await create.json() as { session_id?: string; devin_id?: string }
          devinId = created.session_id ?? created.devin_id
          if (!devinId) throw new Error("Devin returned an invalid session")
          const thread = saved?.thread ?? randomUUID()
          if (!saved?.thread) emit({ type: "thread", id: thread })
          await store.save(sessionId, {
            thread, nativeThread: devinId, status: "active", updatedAt: new Date().toISOString(),
          }).catch(() => undefined)
        }

        emit({ type: "status", phase: "running", message: "Devin is working" })
        const deadline = Date.now() + turnTimeoutMs
        let lastStatusEmit = 0
        for (;;) {
          if (input.signal?.aborted) { reason = "interrupted"; break }
          if (Date.now() > deadline) {
            emit({ type: "status", phase: "provider", message: "Devin turn timed out — the session keeps running; check it in Devin" })
            reason = "interrupted"
            break
          }
          const statusResponse = await api(auth, "GET", orgPath(auth, `/${encodeURIComponent(devinId!)}`), undefined, input.signal)
          if (statusResponse.ok) {
            const session = await statusResponse.json() as { status?: string; status_detail?: string | null }
            const status = String(session.status ?? "")
            const detail = String(session.status_detail ?? "")
            if (Date.now() - lastStatusEmit > 60_000) {
              lastStatusEmit = Date.now()
              emit({ type: "status", phase: "running", message: `Devin · ${detail || status}`.slice(0, 300) })
            }
            if (status === "exit" || detail === "finished") { reason = "completed"; break }
            if (status === "error" || detail === "error") { reason = "failed"; break }
            if (status === "suspended") { reason = "interrupted"; break }
          }
          await drainMessages(auth, devinId!, emit, input.signal)
          await sleep(pollMs, input.signal)
        }
        // Final drain so the closing message isn't lost.
        if (!input.signal?.aborted) await drainMessages(auth, devinId!, emit, input.signal).catch(() => undefined)
        emit({ type: "finish", reason })
        await finish(reason)
        return reason
      } catch (error) {
        reason = input.signal?.aborted ? "interrupted" : "failed"
        if (reason === "failed") {
          emit({ type: "status", phase: "provider", message: (error instanceof Error ? error.message : String(error)).slice(0, 300) })
        }
        emit({ type: "finish", reason })
        await finish(reason)
        return reason
      }
    },
  }
}
