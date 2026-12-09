import { invoke } from "@tauri-apps/api/core"
import { installNovaClientPlatform } from "@super/nova/client-platform"
import { desktopComputerSetupSchema } from "@super/nova/computer-use"

import { directory, serializeFolderHandle, restoreFolderHandle } from "./folder-handles"

export function installDesktopPlatform() {
  installNovaClientPlatform({ computerControl: true, embeddedTerminal: true,
    serializeFolderHandle,
    restoreFolderHandle,
    computerSetup: async () => {
      const [response, permissions] = await Promise.all([
        fetch("/desktop/computer/setup", { cache: "no-store" }),
        invoke<{ accessibility: boolean | null; screenRecording: boolean | null }>("computer_permissions"),
      ])
      if (!response.ok) throw new Error("Could not check this Mac. Restart Nova and retry.")
      const setup = desktopComputerSetupSchema.parse(await response.json())
      return desktopComputerSetupSchema.parse({ ...setup, permissions: {
        accessibility: setup.permissions.accessibility ?? permissions.accessibility,
        screenRecording: permissions.screenRecording,
      } })
    },
    openComputerPermissionSettings: permission => invoke("open_computer_permission_settings", { permission }), localAgentRequest: (input, signal) => fetch("/desktop/agent-turn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal }), connectLocalCodex: () => invoke("start_local_codex"), captureScreen: async () => {
    const value = await invoke<string | null>("capture_screen")
    if (!value) throw new DOMException("Screen capture cancelled", "NotAllowedError")
    return new File([Uint8Array.from(atob(value), char => char.charCodeAt(0))], "screen-capture.jpg", { type: "image/jpeg" })
  }, productOrigin: "https://nova.supercodeai.tech", openExternal: url => invoke("open_external", { url }), openTerminal: async input => {
      const response = await fetch("/desktop/terminal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })
      const payload = await response.json().catch(() => null) as { error?: string; ok?: boolean; path?: string; app?: string } | null
      if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "Could not open the system terminal")
      return { ok: true, path: payload.path ?? "", app: payload.app ?? "Terminal" }
    }, workspaceRequest: (path, input) => fetch(`/desktop/workspace${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }) })
  Object.assign(window, { showDirectoryPicker: async () => {
    const folder = await invoke<{ id: string; name: string } | null>("choose_folder")
    if (!folder) throw new DOMException("Folder picker cancelled", "AbortError")
    return directory(folder.id, folder.name)
  } })
  window.open = (path?: string | URL) => {
    if (!path) return null
    const url = new URL(path, window.location.href)
    if (url.origin === window.location.origin) {
      window.history.pushState(null, "", url)
      window.dispatchEvent(new PopStateEvent("popstate"))
    } else void invoke("open_external", { url: url.href }).catch(error => console.error("Could not open link", error))
    return null
  }
  document.addEventListener("click", event => {
    const anchor = (event.target as Element).closest?.("a[href]") as HTMLAnchorElement | null
    if (!anchor) return
    const url = new URL(anchor.href)
    if (url.origin !== window.location.origin) {
      event.preventDefault()
      void invoke("open_external", { url: url.href })
    }
  })
}
