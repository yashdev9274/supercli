"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Monitor } from "@/modules/nova-web/nova-icons"
import { novaClientPlatform } from "@super/nova/client-platform"
import type { DesktopComputerSetup } from "@super/nova/computer-use"

import { NovaComputerClient } from "../computer-client"
import { useVisiblePolling } from "../use-visible-polling"

export function ComputerUseSection({ userId }: { userId: string }) {
  const platform = novaClientPlatform()
  const native = Boolean(platform?.computerControl)
  const client = useMemo(() => new NovaComputerClient(userId), [userId])
  const [state, setState] = useState<Awaited<ReturnType<NovaComputerClient["status"]>> | null>(null)
  const [setup, setSetup] = useState<DesktopComputerSetup | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [activity, setActivity] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const operation = useRef<AbortController | null>(null)
  useEffect(() => () => operation.current?.abort(), [])
  const refresh = useCallback(async () => {
    if (!native) return
    const results = await Promise.allSettled([client.status(), platform?.computerSetup?.() ?? Promise.resolve(null)])
    const remote = results[0]
    const local = results[1]
    if (remote.status === "fulfilled") setState(remote.value)
    if (local.status === "fulfilled") setSetup(local.value)
    const failure = results.find(result => result.status === "rejected")
    setRefreshError(failure?.status === "rejected" ? failure.reason instanceof Error ? failure.reason.message : "Could not check this computer" : null)
  }, [client, native, platform])
  useVisiblePolling(refresh, 5000, native)
  async function setEnabled(id: string | undefined, enabled: boolean, local = false) {
    if (busy) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError(null)
    setActivity(null)
    try {
      if (enabled && local && platform?.computerSetup) {
        const current = await platform.computerSetup()
        setSetup(current)
        id = current.deviceId ?? undefined
      }
      if (!id) throw new Error("This Mac is still registering. Keep Nova signed in, refresh checks, then retry.")
      setActivity(enabled ? "Connecting this computer…" : "Disabling computer use…")
      await client.setEnabled(id, enabled)
      if (enabled) setState(await client.waitUntilEnabled(id, controller.signal))
      await refresh()
      setActivity(enabled ? "Computer use is ready." : "Computer use is disabled.")
    } catch (cause) {
      if (!controller.signal.aborted) { setActivity(null); setError(cause instanceof Error ? cause.message : "Could not update computer use") }
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  async function openPermission(permission: "accessibility" | "screen-recording") {
    try { await platform?.openComputerPermissionSettings?.(permission) }
    catch { setError("Open System Settings → Privacy & Security and allow Nova for this permission.") }
  }
  const thisMac = state?.devices.find(device => device.id === setup?.deviceId)
  const button = "rounded-lg border border-border px-3 py-2 text-xs hover:bg-accent disabled:opacity-50"
  return <div className="max-w-[640px] text-foreground">
    {native ? <>
      <h1 className="text-[22px] font-medium tracking-tight">Computer use</h1>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">Nova Desktop includes everything needed to control this Mac. Sign in, allow macOS permissions, then enable computer use.</p>
      <section className="mt-6 rounded-xl border border-border bg-card p-5" aria-labelledby="this-computer-heading">
        <div className="flex items-center justify-between gap-3"><h2 id="this-computer-heading" className="text-sm font-medium">{setup ? `${setup.displayName} · This Mac` : "This Mac"}</h2><button type="button" onClick={() => void refresh()} className={button}>Refresh checks</button></div>
        {!setup && platform?.computerSetup ? <p role="status" className="mt-4 text-xs text-muted-foreground">Checking this Mac’s connection and permissions…</p> : null}
        {thisMac?.online && state?.deviceId !== thisMac.id ? <button type="button" className={`${button} mt-3`} onClick={() => { client.select(thisMac.id); void refresh() }}>Use this Mac for computer tasks</button> : null}
        <ol className="mt-4 space-y-4 text-xs">
          <li><p className="font-medium">1. Nova account</p><p className="mt-1 text-muted-foreground">{setup?.deviceId ? "This Mac is registered with your Nova account. No pairing code or separate companion is needed." : setup?.state === "signed-out" ? "Sign in to Nova to register this Mac automatically." : "Registering this Mac with your Nova account…"}</p></li>
          <li><p className="font-medium">2. macOS permissions</p><div className="mt-2 space-y-2">{([{ id: "accessibility", label: "Accessibility", granted: setup?.permissions.accessibility, description: "Lets Nova read controls, click, and type in applications." }, { id: "screen-recording", label: "Screen Recording", granted: setup?.permissions.screenRecording, description: "Lets Nova capture your screen when you request it." }] as const).map(permission => <div key={permission.id} className="flex items-center justify-between gap-3"><div><p>{permission.label} · {permission.granted === true ? "Allowed" : permission.granted === false ? "Not allowed" : "Not checked"}</p><p className="mt-1 text-muted-foreground">{permission.description}</p></div>{permission.granted !== true && platform?.openComputerPermissionSettings ? <button type="button" className={button} aria-label={`Request ${permission.label} access for Nova`} onClick={() => void openPermission(permission.id)}>Request access</button> : null}</div>)}</div><p className="mt-3 leading-5 text-muted-foreground">Click Request access to add Nova to the macOS permission list, then allow Nova in System Settings → Privacy &amp; Security. If Nova is missing, use the + button to select Nova.app. If macOS asks you to quit and reopen Nova, do that, then refresh the checks. Accessibility is required for control; Screen Recording is required for captures.</p></li>
          <li className="flex items-center justify-between gap-3"><div><p className="font-medium">3. Enable this Mac</p><p className="mt-1 text-muted-foreground">{thisMac?.enabled ? setup?.state === "enabled" ? "Ready for computer-use tasks." : setup?.state === "permission-required" ? "The computer-control driver needs Accessibility access. Allow Nova in System Settings, quit and reopen Nova, then refresh." : setup?.state === "error" ? "Computer control could not start. Restart Nova and refresh the checks." : "Starting computer control…" : "Nova only acts while computer use is enabled."}</p></div><button type="button" className={button} disabled={busy} onClick={() => void setEnabled(thisMac?.id, !thisMac?.enabled, true)}>{busy ? "Updating computer use…" : thisMac?.enabled ? "Disable computer use" : "Enable computer use"}</button></li>
        </ol>
        {activity ? <p role="status" className="mt-4 text-xs text-muted-foreground">{activity}</p> : null}
        {error || setup?.error || refreshError ? <p role="alert" className="mt-4 text-xs text-red-400">{error ?? setup?.error ?? refreshError}</p> : null}
        <p className="mt-5 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">In chat, use <code>/computer-use inspect the open browser window</code>. Computer tasks use Nova’s Supercode harness. You can disable control here at any time.</p>
      </section>
      {state && state.devices.some(device => device.id !== setup?.deviceId) ? <section className="mt-6 rounded-xl border border-border bg-card p-5"><h2 className="text-sm font-medium">Other connected computers</h2>{state.devices.filter(device => device.id !== setup?.deviceId).map(device => <div key={device.id} className="mt-4 flex items-center justify-between gap-4"><label className="flex items-center gap-3 text-xs"><input type="radio" name="nova-computer" checked={state.deviceId === device.id} onChange={() => { client.select(device.id); void refresh() }} /><span>{device.displayName}<span className="ml-2 text-muted-foreground">{device.online ? device.state : "Offline"}</span></span></label><button type="button" className={button} disabled={busy || !device.online} onClick={() => void setEnabled(device.id, !device.enabled)}>{device.enabled ? "Disable" : "Enable"}</button></div>)}</section> : null}
    </> : null}
    <section className={native ? "mt-8" : ""}>
      <h2 className="text-sm font-medium">Screen and files</h2>
      <div className="mt-4 rounded-xl border border-border bg-card p-5"><div className="flex items-start gap-3"><Monitor className="mt-0.5 size-5 text-muted-foreground" /><div><h3 className="text-sm font-medium">Share what Nova can see</h3><p className="mt-2 text-xs leading-5 text-muted-foreground">{native ? "In chat, choose “Capture screen” from the attachment menu to attach a screenshot of this Mac. You can review before sending." : "In a chat, open the attachment menu and choose “Capture screen”. Your browser will ask you to select a screen, window, or tab. Nova attaches one image to your message for you to review before sending."}</p><p className="mt-3 text-xs leading-5 text-muted-foreground">Choose “Files, photos, documents” to attach selected files, or connect a folder for local file references. Screen captures are snapshots.</p></div></div></div>
    </section>
  </div>
}
