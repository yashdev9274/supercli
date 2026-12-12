import { browserLiveViewUrl } from "./browser-view"

export type BrowserViewport = { width: number; height: number }

export function browserViewport(width: number, height: number, navigation: boolean): BrowserViewport | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 100 || height < 100) return null
  return {
    width: Math.min(2560, Math.max(100, Math.floor(width))),
    height: Math.min(1600, Math.max(100, Math.floor(height) - (navigation ? 28 : 0))),
  }
}

export function browserViewportConnection(value: unknown): string | null {
  const liveView = browserLiveViewUrl(value)
  if (!liveView) return null
  const address = new URL(liveView).searchParams.get("wss")
  if (!address) return null
  try {
    const url = new URL(address.startsWith("wss://") ? address : `wss://${address}`)
    if (url.protocol !== "wss:" || url.username || url.password || url.port) return null
    if (url.hostname !== "connect.browserbase.com" && !/^connect(?:-v2)?\.(us-west-2|us-east-1|eu-central-1|ap-southeast-1|usw2|use1|euc1|apse1)\.browserbase\.com$/.test(url.hostname)) return null
    return url.href
  } catch { return null }
}

/** The live-view credential already authorizes this browser. Only resize it. */
export async function resizeBrowserViewport(
  liveView: string,
  viewport: BrowserViewport,
  signal: AbortSignal,
  createSocket: (url: string) => WebSocket = (url) => new WebSocket(url),
): Promise<void> {
  const connection = browserViewportConnection(liveView)
  if (!connection || signal.aborted) return
  const socket = createSocket(connection)
  let resized = false
  let nextId = 0
  const waiting = new Map<number, { resolve: (result: Record<string, unknown>) => void; reject: () => void }>()
  const failure = () => new Error("Could not fit the browser to this panel. Reconnect to retry.")
  const cancel = () => {
    socket.close()
    for (const item of waiting.values()) item.reject()
    waiting.clear()
  }
  const timer = setTimeout(cancel, 8_000)
  signal.addEventListener("abort", cancel, { once: true })
  const command = (method: string, params: object, sessionId?: string) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const id = ++nextId
    waiting.set(id, { resolve, reject: () => reject(failure()) })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  socket.addEventListener("message", (event) => {
    try {
      const payload = JSON.parse(String(event.data))
      const pending = waiting.get(payload.id)
      if (!pending) return
      waiting.delete(payload.id)
      if (payload.error) pending.reject()
      else pending.resolve(payload.result ?? {})
    } catch { /* Ignore unrelated provider events. */ }
  })
  socket.addEventListener("close", () => {
    for (const item of waiting.values()) item.reject()
    waiting.clear()
  })
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true })
      socket.addEventListener("error", () => reject(failure()), { once: true })
      socket.addEventListener("close", () => reject(failure()), { once: true })
    })
    if (signal.aborted) return
    const metrics = { ...viewport, deviceScaleFactor: 1, mobile: false }
    // Live-view sockets are usually page-scoped. A browser-scoped connection
    // requires attaching to the same default page before issuing emulation.
    try {
      await command("Emulation.setDeviceMetricsOverride", metrics)
    } catch {
      if (signal.aborted || socket.readyState !== WebSocket.OPEN) throw failure()
      const result = await command("Target.getTargets", {})
      const targets = result.targetInfos as Array<{ type?: string; targetId?: string }> | undefined
      const page = targets?.find((target) => target.type === "page" && target.targetId)
      if (!page) throw failure()
      const attached = await command("Target.attachToTarget", { targetId: page.targetId, flatten: true })
      if (typeof attached.sessionId !== "string") throw failure()
      await command("Emulation.setDeviceMetricsOverride", metrics, attached.sessionId)
    }
    // Emulation is scoped to this CDP attachment. Keep it while the user owns
    // the view, then abort/disconnect on handoff, resize, or component cleanup.
    resized = true
  } catch {
    if (!signal.aborted) throw failure()
  } finally {
    clearTimeout(timer)
    if (!resized) {
      signal.removeEventListener("abort", cancel)
      cancel()
    }
  }
}
