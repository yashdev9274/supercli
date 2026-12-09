/** Optional client-only platform capabilities. Web keeps its existing transports. */
export type NovaClientPlatform = {
  computerControl?: boolean
  computerSetup?: () => Promise<import("./computer-use").DesktopComputerSetup>
  openComputerPermissionSettings?: (permission: "accessibility" | "screen-recording") => Promise<void>
  connectLocalCodex?: () => Promise<{ port: number; code: string }>
  localAgentRequest?: (input: { provider: string; content: string; model?: string; workspaceId?: string }, signal: AbortSignal) => Promise<Response>
  captureScreen?: () => Promise<File>
  serializeFolderHandle?: (handle: unknown) => unknown
  restoreFolderHandle?: (record: unknown) => Promise<unknown>
  productOrigin?: string
  openExternal?: (url: string) => Promise<void>
  openTerminal?: (input: { workspaceId?: string; folderId?: string }) => Promise<{ ok: boolean; path: string; app: string }>
  embeddedTerminal?: boolean
  workspaceRequest: (path: string, input: unknown) => Promise<Response>
}
let platform: NovaClientPlatform | null = null
export function installNovaClientPlatform(value: NovaClientPlatform | null): void { platform = value }
export function novaClientPlatform(): NovaClientPlatform | null { return platform }

export function novaProductOrigin(): string {
  return platform?.productOrigin ?? (typeof window === "undefined" ? "" : window.location.origin)
}
export async function openNovaExternal(url: string): Promise<void> {
  if (platform?.openExternal) return platform.openExternal(url)
  window.location.href = url
}
