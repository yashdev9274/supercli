import { fork, type ChildProcess } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import type { BridgeStart, Handoff } from "./protocol"

type Run = {
  id: string
  owner: string
  worker: ChildProcess
  pending: Map<string, Handoff>
  lastSeen: number
  emit: (event: Record<string, unknown>) => void
  done: () => void
  close: () => void
}

const MAX_ACTIVE = 32
const MAX_IDLE = 6
const MAX_LIVE = MAX_ACTIVE + MAX_IDLE
const HEARTBEAT_TIMEOUT_MS = 90_000
const CANCEL_GRACE_MS = 5_000
const IDLE_REAP_MS = 10 * 60_000

/** Warm pool of isolated workers. Runs reuse idle workers instead of paying a
 * fork + module load per turn; a heartbeat lease replaces the old wall-clock kill. */
export class BridgeService {
  private runs = new Map<string, Run>()
  private byWorker = new Map<ChildProcess, Run>()
  private idle: ChildProcess[] = []
  private idleAt = new Map<ChildProcess, number>()
  private live = new Set<ChildProcess>()
  private killTimers = new Map<ChildProcess, NodeJS.Timeout>()
  private sweeper = setInterval(() => this.sweep(), 15_000)

  constructor() { this.sweeper.unref?.() }

  private sweep() {
    const now = Date.now()
    for (const worker of [...this.idle]) {
      if (now - (this.idleAt.get(worker) ?? now) > IDLE_REAP_MS) this.kill(worker)
    }
    for (const run of [...this.runs.values()]) {
      if (now - run.lastSeen <= HEARTBEAT_TIMEOUT_MS) continue
      this.byWorker.delete(run.worker)
      this.runs.delete(run.id)
      run.emit({ type: "error", message: "CLI harness worker stopped responding" })
      run.done()
      this.kill(run.worker)
    }
  }

  private acquire(): ChildProcess {
    const pooled = this.idle.pop()
    if (pooled) {
      this.idleAt.delete(pooled)
      const timer = this.killTimers.get(pooled)
      if (timer) { clearTimeout(timer); this.killTimers.delete(pooled) }
      return pooled
    }
    if (this.live.size >= MAX_LIVE) throw new Error("CLI harness capacity reached")
    const worker = fork(fileURLToPath(new URL("./worker.ts", import.meta.url)), [], {
      // Never inherit provider credentials, home-directory config, or DB secrets.
      env: { PATH: process.env.PATH, NODE_ENV: "production", HOME: "/nonexistent" },
      execArgv: [], cwd: fileURLToPath(new URL("../../", import.meta.url)),
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    })
    this.live.add(worker)
    // Pooled workers must not pin the parent's event loop (tests, shutdown).
    worker.unref?.()
    worker.channel?.unref?.()
    worker.on("message", (raw: unknown) => this.onMessage(worker, raw))
    worker.on("error", () => this.fail(worker))
    worker.on("exit", () => this.fail(worker))
    return worker
  }

  private onMessage(worker: ChildProcess, raw: unknown) {
    const message = raw as Record<string, unknown>
    if (message.type === "ready") { this.release(worker); return }
    const run = this.byWorker.get(worker)
    if (!run) return
    run.lastSeen = Date.now()
    if (message.type === "done") {
      this.byWorker.delete(worker)
      this.runs.delete(run.id)
      run.done()
      return
    }
    if (message.type === "rpc") {
      const payload = message.payload as Record<string, unknown>
      const handoff: Handoff = { type: "handoff", id: String(message.id), kind: message.kind as Handoff["kind"], payload, hash: createHash("sha256").update(JSON.stringify([run.id, message.id, message.kind, payload])).digest("hex") }
      run.pending.set(handoff.id, handoff)
      run.emit(handoff)
    } else if (message.type === "event") {
      run.emit(message.event as Record<string, unknown>)
    }
  }

  private release(worker: ChildProcess) {
    const timer = this.killTimers.get(worker)
    if (timer) { clearTimeout(timer); this.killTimers.delete(worker) }
    if (!this.live.has(worker)) return
    if (this.idle.length < MAX_IDLE) {
      this.idle.push(worker)
      this.idleAt.set(worker, Date.now())
    } else this.kill(worker)
  }

  private kill(worker: ChildProcess) {
    const timer = this.killTimers.get(worker)
    if (timer) { clearTimeout(timer); this.killTimers.delete(worker) }
    this.live.delete(worker)
    const idleIndex = this.idle.indexOf(worker)
    if (idleIndex >= 0) this.idle.splice(idleIndex, 1)
    this.idleAt.delete(worker)
    this.byWorker.delete(worker)
    for (const run of this.runs.values()) if (run.worker === worker) { this.runs.delete(run.id); break }
    worker.kill("SIGKILL")
  }

  private fail(worker: ChildProcess) {
    const wasLive = this.live.delete(worker)
    const idleIndex = this.idle.indexOf(worker)
    if (idleIndex >= 0) this.idle.splice(idleIndex, 1)
    this.idleAt.delete(worker)
    const timer = this.killTimers.get(worker)
    if (timer) { clearTimeout(timer); this.killTimers.delete(worker) }
    if (!wasLive && idleIndex < 0 && !timer) return
    const run = this.byWorker.get(worker)
    if (!run) return
    this.byWorker.delete(worker)
    this.runs.delete(run.id)
    run.emit({ type: "error", message: "CLI harness worker stopped unexpectedly" })
    run.done()
  }

  start(owner: string, input: BridgeStart, emit: (event: Record<string, unknown>) => void, done: () => void): { id: string; close: () => void } {
    if (this.runs.size >= MAX_ACTIVE || [...this.runs.values()].filter((run) => run.owner === owner).length >= 3) throw new Error("CLI harness capacity reached")
    const worker = this.acquire()
    const id = randomUUID()
    let closed = false
    let finished = false
    const finish = () => { if (finished) return; finished = true; done() }
    const run: Run = { id, owner, worker, pending: new Map(), lastSeen: Date.now(), emit, done: finish, close: () => {} }
    this.runs.set(id, run)
    this.byWorker.set(worker, run)
    run.close = () => {
      if (closed) return
      closed = true
      this.runs.delete(id)
      this.byWorker.delete(worker)
      try { worker.send({ type: "cancel" }) } catch { /* worker already gone */ }
      const timer = setTimeout(() => this.kill(worker), CANCEL_GRACE_MS)
      timer.unref?.()
      this.killTimers.set(worker, timer)
      finish()
    }
    try {
      worker.send({ type: "start", input })
    } catch {
      this.runs.delete(id)
      this.byWorker.delete(worker)
      this.kill(worker)
      throw new Error("CLI harness worker unavailable")
    }
    return { id, close: run.close }
  }

  reply(owner: string, runId: string, id: string, hash: string, value: unknown, error?: string): boolean {
    const run = this.runs.get(runId)
    const pending = run?.pending.get(id)
    if (!run || run.owner !== owner || !pending || pending.hash !== hash) return false
    run.pending.delete(id)
    try {
      run.worker.send({ type: "reply", id, value, error })
    } catch {
      return false
    }
    return true
  }
}
