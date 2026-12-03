import { createHash, randomUUID } from "node:crypto"
import { homedir } from "node:os"
import { join } from "node:path"
import { z } from "zod"
import { DESKTOP_MODELS, desktopUserAttachmentsSchema } from "@super/nova/desktop"
import { workspacePatchChangesSchema } from "@super/nova/workspace-patch"
import { serveWorkspaceReads } from "@super/nova/workspace-reader"

import { desktopAuth } from "./desktop-auth"
import { desktopWorkspaces } from "./desktop-workspaces"
import { desktopLocalTasks } from "./desktop-local-tasks"
import { CodexShutdownError } from "./codex-rpc"
import { createDesktopRunStore, DESKTOP_RUN_RETENTION_MS, type DesktopEvent as Event, type DesktopRunStore, type StoredDesktopRun } from "./desktop-run-store"

const inputSchema = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  content: z.string().trim().min(1).max(20_000),
  model: z.string().min(1).max(128),
  provider: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/).default("supercode"),
  effort: z.string().min(1).max(32).optional(),
  userAttachments: z.custom<ReturnType<typeof desktopUserAttachmentsSchema.parse>>((value) => desktopUserAttachmentsSchema.safeParse(value).success).default([]),
  mode: z.enum(["chat", "plan", "agent"]).default("chat"),
  execution: z.enum(["cloud", "local-codex"]).default("cloud"),
}).strict().refine((input) => input.execution === "local-codex" ? input.userAttachments.length === 0 : input.provider !== "supercode" || (DESKTOP_MODELS as readonly string[]).includes(input.model))
const eventSchema = z.object({ type: z.string().min(1).max(64), runId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(), content: z.string().max(100_000).optional(), message: z.unknown().optional(), phase: z.string().max(128).optional(), reason: z.string().max(128).optional() }).passthrough()
type Run = StoredDesktopRun & { done: boolean; bytes: number; abort: AbortController }

export function createDesktopTurns(options: {
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
  readToken?: typeof desktopAuth.token
  readIdentity?: typeof desktopAuth.identity
  prepareWorkspace?: typeof desktopWorkspaces.prepare
  workspaceAccess?: typeof desktopWorkspaces.access
  store?: DesktopRunStore
  executeLocal?: typeof desktopLocalTasks.execute
} = {}) {
  const runs = new Map<string, Run>()
  const starting = new Set<string>()
  let initialization: Promise<void> | undefined
  const writes = new Map<string, Promise<void>>()
  const persist = (run: Run) => {
    const pending = (writes.get(run.id) ?? Promise.resolve()).catch(() => {}).then(() => {
      const content = { id: run.id, owner: run.owner, sessionId: run.sessionId, prompt: run.prompt, model: run.model, execution: run.execution, ...(run.hostedRunId ? { hostedRunId: run.hostedRunId } : {}), status: run.status, events: run.events, created: run.created }
      return options.store?.save(run.version === 1 ? { ...content, version: 1 } : { ...content, version: 2, ownerKind: "account" })
    })
    writes.set(run.id, pending)
    void pending.finally(() => { if (writes.get(run.id) === pending) writes.delete(run.id) }).catch(() => {})
    return pending
  }
  const initialize = () => initialization ??= (async () => {
    for (const stored of await options.store?.load() ?? []) {
      const run: Run = { ...stored, done: true, bytes: 0, abort: new AbortController() }
      if (run.status === "running" || run.status === "stopping") {
        const uncertainShutdown = run.status === "stopping" && run.execution === "local-codex"
        run.status = uncertainShutdown ? "shutdown-unconfirmed" : "interrupted"
        run.events.push({ type: "error", message: uncertainShutdown ? "The service restarted while stopping local Codex. Process shutdown could not be confirmed; inspect it before retrying." : run.execution === "local-codex" ? "The local service restarted during this task. Review the workspace before retrying." : "The local service restarted. The hosted run may still be active; inspect its history before starting another turn." })
        run.events.push({ type: "finish", reason: run.status })
        await persist(run)
      }
      runs.set(run.id, run)
    }
  })()
  async function owner() {
    const token = (await (options.readToken ?? desktopAuth.token)())?.access_token
    if (typeof token !== "string" || !token || /\s/.test(token)) return null
    const identity = await (options.readIdentity ?? desktopAuth.identity)()
    if (!identity || !identity.issuer || !identity.subject) return null
    if ((await (options.readToken ?? desktopAuth.token)())?.access_token !== token) return null
    return {
      token,
      legacy: createHash("sha256").update(token).digest("hex"),
      id: createHash("sha256").update(JSON.stringify(["nova-desktop-account-v1", identity.issuer, identity.subject])).digest("hex"),
    }
  }
  async function recover(identity: NonNullable<Awaited<ReturnType<typeof owner>>>) {
    await initialize()
    for (const [id, run] of runs) {
      // A legacy token-owned journal can only be claimed using that exact token
      // and a verified account identity, never merely by knowing a session ID.
      if (run.version !== 1 || run.owner !== identity.legacy) continue
      const migrated: Run = { ...run, version: 2, ownerKind: "account", owner: identity.id }
      await persist(migrated)
      runs.set(id, migrated)
    }
  }
  async function execute(run: Run, input: z.infer<typeof inputSchema>, token: string) {
    const readerCancellation = new AbortController()
    let workspaceReader: Promise<void> | undefined
    const timeout = setTimeout(() => run.abort.abort(), 600_000)
    const push = async (event: Event) => {
      run.bytes += Buffer.byteLength(JSON.stringify(event))
      if (run.bytes > 2_000_000 || run.events.length >= 10_000) throw new Error("Turn output exceeded the desktop limit")
      run.events.push(event)
    }
    try {
      if (input.execution === "local-codex") {
        let outcome: "completed" | "failed" | "interrupted" | undefined
        await (options.executeLocal ?? desktopLocalTasks.execute)({ ...input, signal: run.abort.signal }, (event) => {
          if (event.type === "thread") return
          if (event.type === "finish") { outcome = event.reason; return }
          // Local runtime emits synchronously; preserve its order in one journal.
          run.bytes += Buffer.byteLength(JSON.stringify(event))
          if (run.bytes > 2_000_000 || run.events.length >= 10_000) { run.abort.abort(); throw new Error("Local output exceeds limits") }
          run.events.push(event)
        })
        // executeLocal returns only after the dedicated process has exited. Its
        // early protocol finish event cannot authorize a terminal desktop state.
        if (run.abort.signal.aborted) run.status = "cancelled"
        else if (!outcome) throw new Error("Local agent ended without a terminal result")
        else run.status = outcome === "completed" ? "completed" : outcome === "interrupted" ? "cancelled" : "failed"
        await push({ type: "finish", reason: run.status })
        return
      }
      const workspace = await (options.prepareWorkspace ?? desktopWorkspaces.prepare)(input.sessionId, input.content)
      if (workspace.localWorktree) {
        const bound = await (options.workspaceAccess ?? desktopWorkspaces.access)(input.sessionId)
        workspaceReader = serveWorkspaceReads({
          sessionId: input.sessionId, workspaceId: bound.id, runId: () => run.hostedRunId,
          signal: AbortSignal.any([run.abort.signal, readerCancellation.signal]),
          request: (path, init) => (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/nova${path}`, { ...init, headers: { ...init?.headers, Authorization: `Bearer ${token}` }, redirect: "error", cache: "no-store" }),
          files: () => desktopWorkspaces.agentFiles(input.sessionId, bound.id),
          read: (path) => desktopWorkspaces.agentRead(input.sessionId, bound.id, path),
        })
      }
      if (input.mode === "agent" && !workspace.localWorktree) throw new Error("Choose and bind a project before starting Agent mode")
      run.abort.signal.throwIfAborted()
      const response = await (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/nova/sessions/${input.sessionId}/turn`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/x-ndjson" },
        body: JSON.stringify({ content: input.content, model: input.model, ...(input.provider !== "supercode" ? { provider: input.provider } : {}), ...(input.effort ? { effort: input.effort } : {}), ...(input.userAttachments.length ? { userAttachments: input.userAttachments } : {}), ...(input.mode !== "chat" ? { mode: input.mode } : {}), clientMessageId: run.id, ...workspace }),
        redirect: "error", signal: run.abort.signal,
      })
      if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/x-ndjson")) {
        throw new Error(response.status === 401 ? "Sign in again to send a message" : `Nova chat is unavailable (HTTP ${response.status})`)
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      let finished = false
      try {
        while (true) {
          const { done, value } = await reader.read()
          run.abort.signal.throwIfAborted()
          buffer += decoder.decode(value, { stream: !done })
          if (buffer.length > 1_000_000) throw new Error("Invalid turn stream")
          let newline: number
          while ((newline = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, newline)
            buffer = buffer.slice(newline + 1)
            if (!line.trim()) continue
            const parsed = eventSchema.parse(JSON.parse(line))
            if (finished) throw new Error("Nova sent events after its terminal event")
            if (parsed.runId) {
              if (run.hostedRunId && run.hostedRunId !== parsed.runId) throw new Error("Hosted run identity changed")
              if (!run.hostedRunId) { run.hostedRunId = parsed.runId; await persist(run) }
            }
            if (parsed.type === "file_proposals" && input.mode === "agent") {
              const files = z.array(z.object({ path: z.string(), content: z.string() }).strip()).min(1).max(8).parse(parsed.proposals)
              const changes = workspacePatchChangesSchema.parse(files.map((file) => ({ ...file, action: workspace.localWorktree?.paths.includes(file.path) ? "update" : "create" })))
              await push({ type: "status", phase: "file-proposals", content: JSON.stringify({ changes }), message: "File changes proposed. Review them before applying." })
            }
            if (["text", "status", "error", "finish"].includes(parsed.type)) {
              if (finished) throw new Error("Nova sent events after its terminal event")
              if (parsed.message !== undefined && (typeof parsed.message !== "string" || parsed.message.length > 20_000)) throw new Error("Invalid turn message")
              await push({ type: parsed.type as Event["type"], ...(parsed.content !== undefined ? { content: parsed.content } : {}), ...(typeof parsed.message === "string" ? { message: parsed.message } : {}), ...(parsed.phase !== undefined ? { phase: parsed.phase } : {}), ...(parsed.reason !== undefined ? { reason: parsed.reason } : {}) })
              if (parsed.type === "finish") {
                finished = true
                run.status = parsed.reason === "awaiting_input" ? "awaiting-input" : parsed.reason === "cancelled" ? "cancelled" : parsed.reason === "error" || parsed.reason === "failed" ? "failed" : "completed"
              }
            }
          }
          if (done) break
        }
        if (buffer.trim() || !finished) throw new Error("Nova response ended unexpectedly; check the thread before retrying")
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
    } catch (error) {
      run.status = error instanceof CodexShutdownError ? "shutdown-unconfirmed" : run.abort.signal.aborted ? input.execution === "local-codex" ? "cancelled" : "observation-stopped" : "failed"
      run.events.push({ type: "error", message: error instanceof CodexShutdownError ? error.message : run.abort.signal.aborted ? input.execution === "local-codex" ? "Local task cancelled. Its dedicated process has exited." : "Stopped observing this turn. The hosted run may continue." : error instanceof Error ? error.message : "Nova chat is unavailable" })
      run.events.push({ type: "finish", reason: run.status })
    } finally {
      readerCancellation.abort()
      await workspaceReader
      clearTimeout(timeout)
      try { await persist(run) } catch { run.events.push({ type: "error", message: "Run recovery could not be saved. Check thread history before retrying." }) }
      run.done = true
    }
  }
  return {
    disconnect() {
      for (const run of runs.values()) if (!run.done && ["running", "stopping"].includes(run.status)) {
        run.status = run.execution === "local-codex" ? "stopping" : "observation-stopped"
        run.abort.abort()
        void persist(run).catch(() => {})
      }
    },
    async start(value: unknown) {
      const parsed = inputSchema.safeParse(value)
      if (!parsed.success) return { state: "invalid", runId: null }
      const identity = await owner()
      if (!identity) return { state: (await (options.readToken ?? desktopAuth.token)())?.access_token ? "identity-unavailable" : "sign-in-required", runId: null }
      await recover(identity)
      if (starting.has(parsed.data.sessionId) || [...runs.values()].some((run) => run.sessionId === parsed.data.sessionId && !run.done)) return { state: "busy", runId: null }
      starting.add(parsed.data.sessionId)
      try {
        for (const [id, run] of runs) if (run.done && Date.now() - run.created > DESKTOP_RUN_RETENTION_MS) { await options.store?.remove(id); runs.delete(id) }
        if (runs.size >= 50) {
          const oldest = [...runs.values()].filter((run) => run.done).sort((a, b) => a.created - b.created)[0]
          if (!oldest) return { state: "busy", runId: null }
          await options.store?.remove(oldest.id)
          runs.delete(oldest.id)
        }
        const run: Run = { version: 2, ownerKind: "account", id: randomUUID(), owner: identity.id, sessionId: parsed.data.sessionId, prompt: parsed.data.content, model: parsed.data.model, execution: parsed.data.execution, status: "running", events: [], done: false, bytes: 0, abort: new AbortController(), created: Date.now() }
        await persist(run)
        runs.set(run.id, run)
        void execute(run, parsed.data, identity.token)
        return { state: "started", runId: run.id }
      } finally { starting.delete(parsed.data.sessionId) }
    },
    async latest(sessionId: string) {
      const identity = await owner()
      if (!identity) return null
      await recover(identity)
      const run = [...runs.values()].filter((run) => run.version === 2 && run.owner === identity.id && run.sessionId === sessionId).sort((a, b) => b.created - a.created)[0]
      return run ? { runId: run.id, prompt: run.prompt, model: run.model, execution: run.execution, status: run.status, done: run.done, canCancelHosted: Boolean(run.hostedRunId && run.execution === "cloud" && !run.done) } : null
    },
    async read(runId: string, after: number) {
      const identity = await owner()
      if (identity) await recover(identity)
      const run = runs.get(runId)
      if (!identity || !run || run.version !== 2 || run.owner !== identity.id || !Number.isSafeInteger(after) || after < 0 || after > run.events.length) return { state: "unavailable", events: [], next: 0, done: true, status: null }
      // Persist before acknowledging observed cursors; avoid rewriting the full
      // snapshot for every token while preserving every event delivered to clients.
      const events = run.events.slice(after, after + 100).map((event, index) => ({ ...event, id: `${run.id}:${after + index}`, cursor: after + index + 1 }))
      if (!run.done) await persist(run)
      const next = after + events.length
      return { state: "ready", events, next, done: run.done && next === run.events.length, status: run.status, canCancelHosted: Boolean(run.hostedRunId && run.execution === "cloud" && !run.done) }
    },
    async cancelHosted(runId: string) {
      const identity = await owner()
      if (identity) await recover(identity)
      const run = runs.get(runId)
      if (!identity || !run || run.version !== 2 || run.owner !== identity.id || run.execution !== "cloud" || run.done || !run.hostedRunId) return { state: "unavailable", status: null }
      try {
        const response = await (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/nova/sessions/${run.sessionId}/runs/${run.hostedRunId}/cancel`, {
          method: "POST", headers: { Authorization: `Bearer ${identity.token}`, Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(12_000),
        })
        if (!response.ok) throw new Error("unavailable")
        const body = z.object({ runId: z.string(), status: z.string().max(128), cancellationRequested: z.boolean(), terminal: z.boolean() }).parse(await response.json())
        if (body.runId !== run.hostedRunId) throw new Error("identity mismatch")
        return { state: body.terminal ? "terminal" : body.cancellationRequested ? "requested" : "unavailable", status: body.status }
      } catch { return { state: "unavailable", status: null } }
    },
    async stop(runId: string) {
      const identity = await owner()
      if (identity) await recover(identity)
      const run = runs.get(runId)
      if (!identity || !run || run.version !== 2 || run.owner !== identity.id || run.done) return false
      if (run.status === "stopping") return true
      if (run.status !== "running") return false
      run.status = run.execution === "local-codex" ? "stopping" : "observation-stopped"
      run.abort.abort()
      await persist(run)
      return true
    },
  }
}

export const desktopTurns = createDesktopTurns({ store: createDesktopRunStore(join(homedir(), ".nova", "desktop", "runs")) })
