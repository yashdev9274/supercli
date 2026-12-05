import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import type { CodexProfileMode } from "./profile"

export type NativeMessage = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown }
export interface CodexRpc {
  request(method: string, params: unknown): Promise<unknown>
  subscribe(listener: (message: NativeMessage) => void): () => void
  close(): void
  waitForExit?(): Promise<void>
}

export class CodexShutdownError extends Error {
  constructor() { super("Local agent shutdown could not be confirmed; inspect its processes before retrying") }
}

export class StdioCodex implements CodexRpc {
  private nextId = 0
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>()
  private listeners = new Set<(message: NativeMessage) => void>()
  private buffer = ""
  private closed = false
  private ready: Promise<void>
  private didExit = false
  private hardKill: ReturnType<typeof setTimeout> | undefined
  private treeKillConfirmed = process.platform !== "win32"

  constructor(private readonly process: ChildProcessWithoutNullStreams, private readonly timeout = 30_000, private readonly processGroup = false) {
    process.stdout.setEncoding("utf8")
    process.stdout.on("data", (chunk: string) => this.receive(chunk))
    process.stderr.resume()
    process.on("error", () => this.close())
    process.on("close", () => {
      this.didExit = true
      if (!process.pid) this.treeKillConfirmed = true
      this.close()
      for (const listener of this.listeners) listener({ method: "nova/processExited" })
      this.listeners.clear()
      if (this.hardKill && !this.groupAlive()) clearTimeout(this.hardKill)
    })
    process.stdin.on("error", () => this.close())
    this.ready = this.sendRequest("initialize", {
      clientInfo: { name: "nova_local", title: "Nova Local", version: "0.1.0" },
    }).then(() => { this.write({ method: "initialized", params: {} }) })
    void this.ready.catch(() => this.close())
  }

  private write(message: NativeMessage): void {
    if (this.closed || this.process.stdin.writableLength > 1_048_576) throw new Error("Codex is unavailable")
    this.process.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private sendRequest(method: string, params: unknown): Promise<unknown> {
    if (this.closed || this.pending.size >= 32) return Promise.reject(new Error("Codex is unavailable"))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.close() }, this.timeout)
      this.pending.set(id, { resolve, reject, timer })
      try { this.write({ id, method, params: params as Record<string, unknown> }) } catch { this.close() }
    })
  }

  async request(method: string, params: unknown): Promise<unknown> {
    await this.ready
    return this.sendRequest(method, params)
  }

  private receive(chunk: string): void {
    if (this.closed) return
    this.buffer += chunk
    try {
      let end: number
      while ((end = this.buffer.indexOf("\n")) >= 0) {
        if (end > 1_048_576) throw new Error("size")
        const line = this.buffer.slice(0, end)
        this.buffer = this.buffer.slice(end + 1)
        if (!line.trim()) continue
        const message = JSON.parse(line) as NativeMessage
        if (!message || typeof message !== "object" || Array.isArray(message)) throw new Error("message")
        if (message.method && message.id !== undefined) {
          // Server→client requests. Approval/permission/user-input requests get
          // protocol-shaped declines — never silent grants; everything else is
          // unsupported in Nova mode.
          const method = String(message.method)
          if (method === "item/permissions/requestApproval") {
            this.write({ id: message.id, result: { permissions: {}, scope: "turn" } })
          } else if (method.endsWith("requestApproval")) {
            this.write({ id: message.id, result: { decision: "decline" } })
          } else if (method === "item/tool/requestUserInput") {
            this.write({ id: message.id, result: { answers: {} } })
          } else if (method === "mcpServer/elicitation/request") {
            this.write({ id: message.id, result: { action: "decline" } })
          } else {
            this.write({ id: message.id, error: { code: -32601, message: "Unsupported in Nova mode" } })
          }
        } else if (message.id !== undefined) {
          const pending = typeof message.id === "number" ? this.pending.get(message.id) : undefined
          if (!pending) continue
          this.pending.delete(message.id as number)
          clearTimeout(pending.timer)
          if ("error" in message) pending.reject(new Error("Codex request failed"))
          else if ("result" in message) pending.resolve(message.result)
          else pending.reject(new Error("Invalid Codex response"))
        } else if (typeof message.method === "string") {
          for (const listener of this.listeners) listener(message)
        }
      }
      if (this.buffer.length > 1_048_576) throw new Error("size")
    } catch { this.close() }
  }

  subscribe(listener: (message: NativeMessage) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error("Codex stopped or timed out"))
    }
    this.pending.clear()
    this.buffer = ""
    const pid = this.process.pid
    if (this.processGroup && pid && process.platform === "win32" && !this.didExit) {
      // Restrict tree termination to this app-owned child PID. No shell or user arguments.
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { timeout: 5000, windowsHide: true }, (error) => {
        this.treeKillConfirmed = !error
      })
    }
    if (!this.processGroup || process.platform !== "win32") this.signal("SIGTERM")
    this.hardKill = setTimeout(() => this.signal("SIGKILL"), this.processGroup && process.platform === "win32" ? 6000 : 2000)
    this.hardKill.unref()
  }

  private signal(signal: "SIGTERM" | "SIGKILL"): void {
    try {
      if (this.processGroup && this.process.pid && process.platform !== "win32") process.kill(-this.process.pid, signal)
      else if (!this.didExit) this.process.kill(signal)
    } catch { /* waitForExit reports unconfirmed shutdown if the owned process remains. */ }
  }

  private groupAlive(): boolean {
    if (!this.processGroup || !this.process.pid || process.platform === "win32") return false
    try { process.kill(-this.process.pid, 0); return true }
    catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH" }
  }

  async waitForExit(): Promise<void> {
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      if (this.didExit && !this.groupAlive() && (!this.processGroup || this.treeKillConfirmed)) {
        if (this.hardKill) clearTimeout(this.hardKill)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new CodexShutdownError()
  }
}

export function codexLaunchArgs(mode: CodexProfileMode): string[] {
  return [
    "app-server", "--listen", "stdio://",
    // Existing mode must preserve the CLI's file/keyring credential backend.
    ...(mode === "isolated" ? ["-c", 'cli_auth_credentials_store="file"'] : []),
    "-c", 'forced_login_method="chatgpt"',
    "-c", 'sandbox_mode="read-only"',
    "-c", 'approval_policy="on-request"',
    "-c", "mcp_servers={}",
    "-c", "analytics.enabled=false",
  ]
}

export function spawnCodex(profile: string, cwd: string, mode: CodexProfileMode = "existing"): StdioCodex {
  const env: NodeJS.ProcessEnv = { CODEX_HOME: profile }
  for (const key of ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "LANG"]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  return new StdioCodex(spawn(process.env.NOVA_CODEX_EXECUTABLE || "codex", codexLaunchArgs(mode), { cwd, env, stdio: ["pipe", "pipe", "pipe"], shell: false, detached: process.platform !== "win32", windowsHide: true }), 30_000, true)
}
