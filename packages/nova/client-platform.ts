/** Optional client-only platform capabilities. Web keeps its existing transports. */
export type NovaClientPlatform = {
  computerControl?: boolean
  connectLocalCodex?: () => Promise<{ port: number; code: string }>
  captureScreen?: () => Promise<File>
  productOrigin?: string
  openExternal?: (url: string) => Promise<void>
  workspaceRequest: (path: string, input: unknown) => Promise<Response>
}
let platform: NovaClientPlatform | null = null
export function installNovaClientPlatform(value: NovaClientPlatform): void { platform = value }
export function novaClientPlatform(): NovaClientPlatform | null { return platform }

export function novaProductOrigin(): string {
  return platform?.productOrigin ?? (typeof window === "undefined" ? "" : window.location.origin)
}
export async function openNovaExternal(url: string): Promise<void> {
  if (platform?.openExternal) return platform.openExternal(url)
  window.location.href = url
}
