import { invoke } from "@tauri-apps/api/core"
import { installNovaClientPlatform } from "@super/nova/client-platform"
import { desktopComputerSetupSchema } from "@super/nova/computer-use"

async function folderRequest(op: string, id: string, path: string, content?: string) {
  const response = await fetch(`/desktop/folder/${op}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, path, content }) })
  if (!response.ok) throw new Error((await response.json()).error ?? "Folder access failed")
  return response
}
function directory(id: string, name: string, path = ""): unknown {
  const child = (value: string) => {
    if (!value || value.includes("/") || value.includes("\\") || value === "." || value === "..") throw new Error("Invalid filename")
    return path ? `${path}/${value}` : value
  }
  const file = (value: string) => ({
    kind: "file", name: value,
    getFile: async () => new File([await (await folderRequest("read", id, child(value))).blob()], value),
    createWritable: async () => ({ write: async (content: string) => { await folderRequest("write", id, child(value), content) }, close: async () => {} }),
  })
  return {
    kind: "directory", name,
    queryPermission: async () => "granted", requestPermission: async () => "granted",
    values: async function* () {
      const entries: Array<{ name: string; kind: string }> = await (await folderRequest("list", id, path)).json()
      for (const entry of entries) yield entry.kind === "directory" ? directory(id, entry.name, child(entry.name)) : file(entry.name)
    },
    getDirectoryHandle: async (value: string, options?: { create?: boolean }) => { if (options?.create) await folderRequest("mkdir", id, child(value)); return directory(id, value, child(value)) },
    getFileHandle: async (value: string) => file(value),
  }
}
export function installDesktopPlatform() {
  installNovaClientPlatform({ computerControl: true,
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
  }, productOrigin: "https://nova.supercodeai.tech", openExternal: url => invoke("open_external", { url }), workspaceRequest: (path, input) => fetch(`/desktop/workspace${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }) })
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
