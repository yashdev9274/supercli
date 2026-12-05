import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import { spawnCodex, type CodexRpc } from "./codex-rpc"
import { startNovaGateway, type NovaGateway } from "./gateway"
import { resolveCodexProfile } from "./profile"
import { LocalCodexRuntime, type LocalEvent } from "./runtime"
import { desktopWorkspaces } from "./desktop-workspaces"

/**
 * Persistent per-session Codex app-server processes. Previously every turn
 * spawned a fresh `codex app-server` + ephemeral read-only thread, so the
 * agent had no memory across messages. Sessions now keep one runtime (and
 * one native thread) alive until idle timeout or explicit close, and the
 * thread mapping is persisted so a server restart can `thread/resume` the
 * native Codex thread (history lives in CODEX_HOME).
 */
const IDLE_MS = 10 * 60_000
const STATE_PATH = join(homedir(), ".supercode", "nova-local-sessions.json")
const MAX_STORED = 200

type StoredSession = { thread: string; native?: string; workspace: string }

function loadSessions(): Record<string, StoredSession> {
  try {
    const parsed = JSON.parse(readFileSync(STATE_PATH, "utf8"))
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function persistSession(sessionId: string, entry: SessionEntry) {
  if (!entry.thread) return
  const all = loadSessions()
  const keys = Object.keys(all)
  const oldest = keys[0]
  if (!(sessionId in all) && keys.length >= MAX_STORED && oldest) delete all[oldest]
  all[sessionId] = { thread: entry.thread, native: entry.agent.nativeThread(entry.thread), workspace: entry.workspace }
  try {
    mkdirSync(dirname(STATE_PATH), { recursive: true })
    writeFileSync(STATE_PATH, JSON.stringify(all))
  } catch { /* persistence is best-effort */ }
}

function clearSessions() {
  try { writeFileSync(STATE_PATH, "{}") } catch { /* best-effort */ }
}

interface SessionEntry {
  agent: LocalCodexRuntime
  rpc: CodexRpc
  sessionId: string
  workspace: string
  thread?: string
  gatewayToken: string
  idle?: ReturnType<typeof setTimeout>
}

const sessions = new Map<string, SessionEntry>()
let gateway: NovaGateway | null = null
async function ensureGateway(): Promise<NovaGateway> {
  if (!gateway) gateway = await startNovaGateway()
  return gateway
}

/** Errors raised before a turn starts streaming — safe to retry on a fresh runtime. */
function isPreflightFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /thread unavailable|codex is unavailable|stopped or timed out|account changed|model unavailable|process exited/i.test(message)
}

function touch(entry: SessionEntry) {
  if (entry.idle) clearTimeout(entry.idle)
  entry.idle = setTimeout(() => void closeEntry(entry.sessionId), IDLE_MS)
  entry.idle.unref?.()
}

async function closeEntry(sessionId: string) {
  const entry = sessions.get(sessionId)
  if (!entry) return
  sessions.delete(sessionId)
  if (entry.idle) clearTimeout(entry.idle)
  gateway?.revoke(entry.gatewayToken)
  entry.agent.close()
  try { await entry.rpc.waitForExit?.() } catch { /* best effort */ }
}

async function entryFor(sessionId: string, workspace: string): Promise<SessionEntry> {
  const existing = sessions.get(sessionId)
  if (existing && existing.workspace === workspace) {
    touch(existing)
    return existing
  }
  if (existing) await closeEntry(sessionId)
  const profile = resolveCodexProfile("existing")
  // Start outside the project to avoid loading its startup configuration.
  const rpc = spawnCodex(profile.path, homedir(), profile.mode)
  const gw = await ensureGateway()
  const grant = gw.register(sessionId)
  const agent = new LocalCodexRuntime(rpc, workspace, "Bound Nova workspace", profile.mode, {
    nova: { url: grant.url },
  })
  const entry: SessionEntry = { agent, rpc, workspace, sessionId, gatewayToken: grant.token }
  // Reattach a persisted native thread after a server restart. When the
  // native thread is gone (or was never recorded), the next turn starts a
  // fresh thread and the mapping is rewritten below.
  const stored = loadSessions()[sessionId]
  if (stored && stored.workspace === workspace && stored.thread && stored.native) {
    if (await agent.adoptThread(stored.thread, stored.native, sessionId)) entry.thread = stored.thread
  }
  sessions.set(sessionId, entry)
  touch(entry)
  return entry
}

export const desktopLocalTasks = {
  async close() {
    await Promise.all([...sessions.keys()].map(closeEntry))
    const gw = gateway
    gateway = null
    await gw?.close()
    clearSessions()
  },
  async models(sessionId: string) {
    const workspace = await desktopWorkspaces.access(sessionId)
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = await entryFor(sessionId, workspace.path)
      try {
        return await entry.agent.models()
      } catch (error) {
        if (attempt === 0 && isPreflightFailure(error)) { await closeEntry(sessionId); continue }
        throw error
      }
    }
    throw new Error("Codex is unavailable")
  },
  async execute(input: { sessionId: string; content: string; model: string; mode?: "chat" | "plan" | "agent"; signal: AbortSignal }, emit: (event: LocalEvent) => void) {
    const workspace = await desktopWorkspaces.access(input.sessionId)
    input.signal.throwIfAborted()
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = await entryFor(input.sessionId, workspace.path)
      const abort = () => entry.agent.interrupt()
      input.signal.addEventListener("abort", abort, { once: true })
      try {
        input.signal.throwIfAborted()
        // Capture the runtime-assigned thread id so later turns (and
        // restarts, via the persisted file) resume the same native thread.
        await entry.agent.turn({ content: input.content, model: input.model, thread: entry.thread, mode: input.mode ?? "chat" }, input.sessionId, input.signal, (event) => {
          if (event.type === "thread") {
            entry.thread = event.id
            persistSession(input.sessionId, entry)
          }
          emit(event)
        })
        persistSession(input.sessionId, entry)
        return
      } catch (error) {
        // Pre-flight failures (dead process, stale thread, account change)
        // are safe to retry on a fresh runtime; mid-turn failures are not.
        if (attempt === 0 && !input.signal.aborted && isPreflightFailure(error)) {
          entry.thread = undefined
          await closeEntry(input.sessionId)
          continue
        }
        throw error
      } finally {
        input.signal.removeEventListener("abort", abort)
        touch(entry)
      }
    }
  },
}
