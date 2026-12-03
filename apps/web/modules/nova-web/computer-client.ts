import { z } from "zod"

const deviceSchema = z.object({ id: z.string(), displayName: z.string(), state: z.string(), online: z.boolean(), enabled: z.boolean(), lastSeenAt: z.string().nullable() })
export type ConnectedComputer = z.infer<typeof deviceSchema>

export function selectComputer(devices: ConnectedComputer[], selectedId: string | null) {
  const selected = devices.find((device) => device.id === selectedId)
  if (selected) return selected
  const online = devices.filter((device) => device.online)
  return online.length === 1 ? online[0] : null
}

export class NovaComputerClient {
  constructor(private readonly userId: string, private readonly fetcher: (url: string, init?: RequestInit) => Promise<Response> = (url, init) => globalThis.fetch(url, init)) {}
  private get key() { return `nova:computer:${this.userId}` }
  select(id: string) { try { localStorage.setItem(this.key, id) } catch { /* Selection remains optional when storage is unavailable. */ } }
  async connect() {
    const response = await this.fetcher("/api/nova/computer-use/link", { method: "POST", signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error("Could not request access to this Mac")
    const link = z.object({ url: z.string(), expiresAt: z.string().datetime() }).parse(await response.json())
    if (!/^nova-computer:\/\/connect\?code=[A-Za-z0-9_-]{43}$/.test(link.url)) throw new Error("Invalid Mac connection request")
    return link
  }
  async disconnect(deviceId: string) {
    const response = await this.fetcher("/api/nova/computer-use", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId, disconnect: true }), signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error("Could not disconnect this computer")
    try { localStorage.removeItem(this.key) } catch { /* Storage is optional. */ }
  }
  async status() {
    const response = await this.fetcher("/api/nova/computer-use", { cache: "no-store", signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error("Could not check the Nova desktop connection")
    const { devices } = z.object({ devices: z.array(deviceSchema) }).parse(await response.json())
    let selectedId: string | null = null
    try { selectedId = localStorage.getItem(this.key) } catch { /* Server rendering has no storage. */ }
    const selected = selectComputer(devices, selectedId)
    if (selected && !selectedId) this.select(selected.id)
    return { devices, deviceId: selected?.id ?? null, connected: selected?.online ?? false, enabled: Boolean(selected?.online && selected.enabled), state: selected?.state ?? "disconnected" }
  }
  async setEnabled(deviceId: string, enabled: boolean) {
    this.select(deviceId)
    const response = await this.fetcher("/api/nova/computer-use", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId, enabled }), signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error("Could not update computer use for this desktop")
  }
}
