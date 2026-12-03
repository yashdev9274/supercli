"use client"

import { useCallback, useMemo, useState } from "react"
import { novaClientPlatform } from "@super/nova/client-platform"
import { NovaComputerClient } from "../computer-client"
import { useVisiblePolling } from "../use-visible-polling"

import { Monitor } from "lucide-react"

export function ComputerUseSection({ userId }: { userId: string }) {
  const native = Boolean(novaClientPlatform()?.computerControl)
  const client = useMemo(() => new NovaComputerClient(userId), [userId])
  const [state, setState] = useState<Awaited<ReturnType<NovaComputerClient["status"]>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => {
    if (!native) return
    try { setState(await client.status()); setError(null) }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not check this computer") }
  }, [client, native])
  useVisiblePolling(refresh, 5000, native)
  async function setEnabled(id: string, enabled: boolean) {
    setBusy(true)
    try { await client.setEnabled(id, enabled); await refresh() }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update computer use") }
    finally { setBusy(false) }
  }
  return (
    <div className="max-w-[640px] text-foreground">
      {native ? <section className="mb-8 rounded-xl border border-border bg-card p-5" aria-labelledby="native-computer-heading">
        <h2 id="native-computer-heading" className="text-sm font-medium">Connected computers</h2>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">Choose the computer Nova uses for /computer-use tasks. Actions run on the selected computer through the Supercode harness.</p>
        {!state ? <p role="status" className="mt-3 text-xs text-muted-foreground">Checking connected computers…</p> : state.devices.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">This computer is registering. Keep Nova open and signed in.</p> : state.devices.map(device => <div key={device.id} className="mt-4 flex items-center justify-between gap-4">
          <label className="flex items-center gap-3 text-xs"><input type="radio" name="nova-computer" checked={state.deviceId === device.id} onChange={() => { client.select(device.id); void refresh() }} /><span>{device.displayName}<span className="ml-2 text-muted-foreground">{device.online ? device.state : "Offline"}</span></span></label>
          <button type="button" disabled={busy || !device.online} onClick={() => void setEnabled(device.id, !device.enabled)} className="rounded-lg border border-border px-3 py-2 text-xs hover:bg-accent disabled:opacity-50">{device.enabled ? "Disable" : "Enable"}</button>
        </div>)}
        {state?.devices.some(device => device.state === "permission-required") ? <p className="mt-4 text-xs text-muted-foreground">Allow Nova in System Settings → Privacy &amp; Security → Accessibility, then restart Nova.</p> : null}
        {error ? <p role="alert" className="mt-3 text-xs text-red-400">{error}</p> : null}
      </section> : null}
      <p className="text-xs text-muted-foreground">Browser access</p>
      <h1 className="mt-5 text-[22px] font-medium tracking-tight">Screen and files</h1>
      <div className="mt-7 rounded-xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <Monitor className="mt-0.5 size-5 text-muted-foreground" />
          <div>
            <h2 className="text-sm font-medium">Share what Nova can see</h2>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">In a chat, open the attachment menu and choose “Capture screen”. Your browser will ask you to select a screen, window, or tab. Nova attaches one image to your message for you to review before sending.</p>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">Choose “Files, photos, documents” to attach selected files, or connect a folder for local file references.</p>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">Screen captures are snapshots. {native ? "Enable a connected computer above to let Nova act in native applications." : "Browser access does not let Nova click or type in other Mac apps."}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
