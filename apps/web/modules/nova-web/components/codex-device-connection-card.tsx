"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { Copy, ExternalLink, Loader2, Plus } from "@/modules/nova-web/nova-icons"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import type { CodexView } from "@/modules/nova/codex/service"
import { ProviderConnectionsSection } from "@/modules/nova-web/components/provider-connections"

const ENDPOINT = "/api/nova/codex/connection"
const ACTIVE = ["starting", "pending", "polling"]
const buttonClass = "rounded-lg border border-white/[0.08] px-3 py-2 text-[12px] hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"

async function connectionRequest(action?: { action: string; attemptId?: string }, signal?: AbortSignal): Promise<CodexView> {
  const response = await fetch(ENDPOINT, {
    method: action ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: action ? { "Content-Type": "application/json" } : undefined,
    body: action ? JSON.stringify(action) : undefined,
    signal,
  })
  const body = await response.json()
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Could not update Codex connection")
  return body as CodexView
}

export function CodexDeviceConnectionCard({ embedded = false, hideSummary = false }: { embedded?: boolean; hideSummary?: boolean } = {}) {
  const [view, setView] = useState<CodexView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const generation = useRef(0)
  const busyRef = useRef(false)
  const request = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const epoch = generation.current
    void connectionRequest(undefined, controller.signal).then((result) => {
      if (generation.current === epoch) setView(result)
    }).catch((failure) => {
      if (!controller.signal.aborted && generation.current === epoch) setError(failure instanceof Error ? failure.message : "Could not load your Codex connection.")
    })
    return () => { controller.abort(); request.current?.abort() }
  }, [])

  useEffect(() => {
    if (!open || busy || !view || !ACTIVE.includes(view.state) || !view.attemptId) return
    const epoch = generation.current
    const controller = new AbortController()
    const attemptId = view.attemptId
    const expiryDelay = view.expiresAt ? Math.max(1000, Date.parse(view.expiresAt) - Date.now()) : Infinity
    const delay = Math.min(expiryDelay, Math.max(1, view.retryAfterSeconds ?? 5) * 1000)
    const timer = setTimeout(() => {
      void connectionRequest({ action: "poll", attemptId }, controller.signal).then((result) => {
        if (generation.current !== epoch) return
        setView(result)
        if (result.state === "connected") window.dispatchEvent(new Event("nova:codex-connection"))
        setError(null)
      }).catch(() => {
        if (controller.signal.aborted || generation.current !== epoch) return
        setError("Could not check Codex authorization. Refresh status before retrying.")
        setOpen(false)
      })
    }, delay)
    return () => { clearTimeout(timer); controller.abort() }
  }, [open, busy, view])

  const act = useCallback(async (action?: { action: string; attemptId?: string }) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    setCopied(false)
    if (action?.action === "start" || action?.action === "connect") setOpen(true)
    const epoch = ++generation.current
    const controller = new AbortController()
    request.current = controller
    try {
      let result = await connectionRequest(action?.action === "connect" ? undefined : action, controller.signal)
      if (generation.current !== epoch) return
      setView(result)
      if (action?.action === "connect" && result.state !== "connected" && !ACTIVE.includes(result.state)) {
        result = await connectionRequest({ action: "start" }, controller.signal)
      }
      if (generation.current !== epoch) return
      setView(result)
      window.dispatchEvent(new Event("nova:codex-connection"))
      if (action?.action === "start") setOpen(true)
      if (action?.action === "cancel" || action?.action === "disconnect") setOpen(false)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Codex connection failed")
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    const onOpen = () => void act({ action: "connect" })
    window.addEventListener("nova:open-codex-connect", onOpen)
    return () => window.removeEventListener("nova:open-codex-connect", onOpen)
  }, [act])

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
    } catch { setError("Could not copy. Select and copy the code manually.") }
  }

  const active = !!view && ACTIVE.includes(view.state)
  const connected = view?.state === "connected"
  const Root = embedded || hideSummary ? "div" : "section"
  return (
    <Root aria-labelledby={hideSummary ? undefined : "codex-device-heading"} className={embedded || hideSummary ? undefined : "mt-10"}>
      {!hideSummary ? <>
        <h2 id="codex-device-heading" className="text-[13px] font-medium">Your connections</h2>
        <p className="mt-2 text-[12px] text-[#a1a1aa]">Connect your own subscriptions to model providers.</p>
      </> : null}
      {!hideSummary ? <>
      <div className="mt-3 flex min-h-16 items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#151517] px-4 py-3">
        <div role="status" className="min-w-0 text-[13px]">
          {connected || active ? <div className="flex items-center gap-3"><span aria-hidden="true" className="flex size-8 items-center justify-center rounded-md bg-white/5 font-mono text-[#a0a0a0]">C</span><div>Codex<p className="mt-0.5 text-[12px] text-[#a1a1aa]">{connected ? "Connection saved · model access checked separately" : "Waiting for authorization"}</p></div></div> : !view && !error ? "Loading connections…" : !view ? "Connections unavailable" : "No connections"}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <>
            {connected || active ? <>
              {active && view?.attemptId ? <button type="button" disabled={busy} className={buttonClass} onClick={() => setOpen(true)}>Resume</button> : null}
              <button type="button" disabled={busy} className={buttonClass} onClick={() => void act({ action: "disconnect" })}>{connected ? "Disconnect" : "Cancel"}</button>
            </> : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><button type="button" aria-label="Connect provider" disabled={busy} className="flex size-7 items-center justify-center rounded-md bg-white/[0.06] text-[#a0a0a0] hover:bg-white/10 disabled:opacity-40"><Plus className="size-4" /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="nova-dropdown w-60 border-white/[0.08] bg-[#151517] p-1.5 text-[#ededed]">
                <DropdownMenuLabel className="text-[12px] font-normal text-[#a1a1aa]">Subscriptions</DropdownMenuLabel>
                <DropdownMenuItem disabled={connected || active} onSelect={() => void act({ action: "start" })} className="cursor-pointer text-[13px] focus:bg-white/5 focus:text-white"><span aria-hidden="true" className="flex size-4 items-center justify-center font-mono text-[#a1a1aa]">C</span>Codex</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent("nova:open-provider-connect", { detail: { provider: "cursor" } }))} className="cursor-pointer text-[13px] focus:bg-white/5 focus:text-white"><span aria-hidden="true" className="flex size-4 items-center justify-center font-mono text-[#a1a1aa]">C</span>Cursor Cloud Agents</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent("nova:open-provider-connect", { detail: { provider: "opencode" } }))} className="cursor-pointer text-[13px] focus:bg-white/5 focus:text-white"><span aria-hidden="true" className="flex size-4 items-center justify-center font-mono text-[#a1a1aa]">O</span>OpenCode Go</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        </div>
      </div>
      {!embedded ? <p className="mt-2 text-[11px] leading-5 text-[#a1a1aa]">Choose OpenAI Codex in the chat model picker to use your subscription. Models and reasoning levels depend on your account. Credentials stay encrypted on Nova’s backend. Disconnect removes Nova’s credentials, not other OpenAI sessions.</p> : null}
      {view?.state === "expired" || view?.state === "failed" ? <p role="status" className="mt-2 text-[12px] text-[#a0a0a0]">{view.state === "expired" ? "The code expired." : "Authorization failed."} Start a new connection using +.</p> : null}
      {error ? <div className="mt-2 flex flex-wrap items-center gap-3"><p role="alert" className="text-[12px] text-red-300">{error}</p><button type="button" disabled={busy} onClick={() => void act()} className="text-[12px] text-[#a0a0a0] underline">Retry</button></div> : null}
      </> : null}
      {!embedded ? <ProviderConnectionsSection showHeading={hideSummary} codex={{ view, busy, connect: () => void act({ action: "connect" }), disconnect: () => void act({ action: "disconnect" }), refresh: () => void act() }} /> : null}
      {hideSummary && !open && error ? <p role="alert" className="mt-2 text-[12px] text-red-300">{error} <button type="button" disabled={busy} className="underline" onClick={() => void act()}>Retry</button></p> : null}
      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next) }}>
        <DialogContent className="gap-3 rounded-xl border-white/[0.08] bg-[#151517] p-5 text-[#ededed] sm:max-w-[448px]">
          <DialogTitle className="text-[13px] font-medium">Connect Codex</DialogTitle>
          <DialogDescription className="text-[13px] text-[#a1a1aa]">Use your own subscription for this provider’s models. To switch profiles, open the verification page in a browser signed in to the ChatGPT account you want to use.</DialogDescription>
          {connected ? <div className="space-y-3"><p role="status" className="text-[13px]">Codex connected. Disconnect to sign in with another ChatGPT profile.</p><button type="button" disabled={busy} className={buttonClass} onClick={() => void act({ action: "disconnect" })}>Disconnect Codex</button></div> : active && view?.userCode ? <>
            <ol className="list-decimal space-y-3 pl-6 text-[13px] leading-[17px] marker:text-[#92929b]">
              <li>In ChatGPT Settings → Security, turn on device code authorization for Codex.
                <p className="mt-1 text-[#92929b]">If your workspace hides the switch, ask your workspace owner to enable device code authentication for Codex CLI.</p>
              </li>
              <li>Copy this code
                <button type="button" aria-label="Copy device code" disabled={busy} className="mt-2 flex items-center gap-3 rounded-md border border-white/[0.08] bg-black/10 px-2.5 py-1.5 hover:bg-white/5" onClick={() => void copy(view.userCode!)}><code className="select-all font-mono tracking-wider">{view.userCode}</code><Copy className="size-3.5 text-[#aaa]" /></button>
              </li>
              <li>Sign in to ChatGPT, select your workspace if prompted, and enter the code.
                <div className="mt-2 flex flex-wrap gap-2">
                  <a href="https://auth.openai.com/codex/device" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="flex items-center gap-2 rounded-md border border-white/[0.08] px-2.5 py-1.5 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-[#f97316]">Verification page <ExternalLink className="size-3.5" /></a>
                  <button type="button" className="flex items-center gap-2 rounded-md border border-white/[0.08] px-2.5 py-1.5 hover:bg-white/5" onClick={() => void copy("https://auth.openai.com/codex/device")}><Copy className="size-3.5" />Copy link</button>
                </div>
              </li>
            </ol>
            <div className="flex items-start gap-2 text-[13px]"><Loader2 aria-hidden="true" className="mt-0.5 size-3.5 animate-spin text-[#92929b]" /><div><p role="status">Waiting for Codex</p><p className="mt-1 text-[#92929b]">Only continue if you started this login in Nova.</p></div></div>
            <p className="pl-6 text-[11px] text-[#92929b]">Expires at {view.expiresAt ? new Date(view.expiresAt).toLocaleTimeString() : "15 minutes"}. Nova stores this login encrypted on its backend.</p>
          </> : busy ? <p role="status" className="flex items-center gap-2 py-4 text-[13px] text-[#aaa]"><Loader2 className="size-4 animate-spin" />Preparing device authorization…</p> : <p role="status" className="text-[13px] text-[#aaa]">{active ? "Preparing device authorization…" : error ? "Could not start the connection." : "Authorization ended. Start a new connection to retry."}</p>}
          {copied ? <p role="status" className="text-xs text-[#aaa]">Copied to clipboard</p> : null}
          {error ? <p role="alert" className="text-xs text-red-300">{error}</p> : null}
          {active && !view?.attemptId && !busy ? <div className="space-y-3"><p role="status" className="text-[13px] text-[#aaa]">This authorization belongs to another session. Disconnect it, then connect again to start a new login.</p><button type="button" className={buttonClass} onClick={() => void act({ action: "disconnect" })}>Disconnect authorization</button></div> : null}
          {!connected && !active && !busy ? <button type="button" className={buttonClass} onClick={() => void act({ action: "start" })}>Start new connection</button> : null}
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <a href="https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan" target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="text-[#f97316] hover:underline">OpenAI sign-in help ↗</a>
            <button type="button" disabled={busy} className="px-2 py-1 text-[#aaa] hover:text-white disabled:opacity-40" onClick={() => active && view?.attemptId ? void act({ action: "cancel", attemptId: view.attemptId }) : setOpen(false)}>{active ? "Cancel" : "Close"}</button>
          </div>
        </DialogContent>
      </Dialog>
    </Root>
  )
}
