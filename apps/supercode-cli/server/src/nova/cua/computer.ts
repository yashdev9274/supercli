import { homedir } from "node:os"
import { delimiter, isAbsolute, join } from "node:path"
import { accessSync, constants, statSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { computerCallSchema, type ComputerStatus } from "@super/nova/computer-use"
import { CuaAdapter } from "./adapter"

function driverExecutable(): string {
  if (process.env.CUA_DRIVER_PATH) return process.env.CUA_DRIVER_PATH
  const name = process.platform === "win32" ? "cua-driver.exe" : "cua-driver"
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue
    const path = join(directory, name)
    try { accessSync(path, constants.X_OK); if (statSync(path).isFile()) return path } catch { /* Try the next installed location. */ }
  }
  return join(homedir(), ".local", "bin", name)
}

export class LocalComputer {
  private adapter: (Pick<CuaAdapter, "computerCall" | "close"> & Partial<Pick<CuaAdapter, "permissions">>) | null = null
  private permissions: ComputerStatus["permissions"]
  private cancellation = new AbortController()
  private busy = false
  private connecting = false
  private generation = 0
  private readonly session = `nova-web-${randomUUID()}`
  constructor(private readonly connect: () => Promise<Pick<CuaAdapter, "computerCall" | "close"> & Partial<Pick<CuaAdapter, "permissions">>> = () => CuaAdapter.connect({ enabled: true, executablePath: driverExecutable(), embedded: true })) {}

  status(): ComputerStatus { return { connected: Boolean(this.adapter), enabled: Boolean(this.adapter), busy: this.busy, ...(this.permissions ? { permissions: this.permissions } : {}) } }
  async enable() {
    if (this.adapter) return this.status()
    if (this.connecting) throw new Error("Computer connection is starting")
    this.connecting = true
    const generation = ++this.generation
    try {
      const adapter = await this.connect()
      this.permissions = await adapter.permissions?.().catch(() => undefined)
      if (generation !== this.generation) { await adapter.close(); throw new Error("Computer connection cancelled") }
      if (this.permissions?.accessibility === false) { await adapter.close(); throw new Error("Accessibility permission is required") }
      this.adapter = adapter
      this.cancellation = new AbortController()
      return this.status()
    } finally { this.connecting = false }
  }
  async disable() {
    this.generation++
    this.cancellation.abort()
    const adapter = this.adapter
    this.adapter = null
    await adapter?.close()
    return this.status()
  }
  async call(value: unknown, signal?: AbortSignal) {
    const input = computerCallSchema.parse(value)
    if (!this.adapter) throw new Error("Enable computer use in settings")
    if (this.busy) throw new Error("Another computer action is running")
    this.busy = true
    try {
      const session = this.session
      let args: Record<string, unknown> = input.tool === "list_apps" || input.tool === "list_windows" ? {} : { ...input.args, session }
      if (input.tool === "get_window_state") args = { ...args, include_screenshot: false, max_elements: 100, tree_format: "markdown" }
      if (input.tool === "run_steps") {
        for (const step of input.args.steps) {
          if (Object.keys(step.args).some((key) => ["pid", "window_id", "target", "app", "window", "delivery_mode", "foreground_fallback", "session"].includes(key))) throw new Error("Actions must use the selected window")
          if (Object.keys(step.args).some((key) => ["x", "y", "coordinates"].includes(key))) throw new Error("Use an observed accessibility element instead of coordinates")
        }
        args = { ...args, observe: { include_screenshot: false, max_elements: 100 }, delivery_mode: "background", foreground_fallback: false }
      }
      return await this.adapter.computerCall(input.tool, args, AbortSignal.any([this.cancellation.signal, ...(signal ? [signal] : [])]))
    } finally { this.busy = false }
  }
}
