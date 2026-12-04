"use client"

import { useEffect, useRef, useState } from "react"
import { openNovaExternal } from "@super/nova/client-platform"

export function CursorLocalSignIn() {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  async function signIn() {
    controller.current?.abort()
    const abort = new AbortController()
    controller.current = abort
    setPending(true)
    setMessage("Preparing Cursor sign-in…")
    let opened = false
    try {
      for (let attempt = 0; attempt < 120; attempt++) {
        abort.signal.throwIfAborted()
        const response = await fetch("/desktop/cursor-login", { method: attempt === 0 ? "POST" : "GET", cache: "no-store", signal: abort.signal })
        if (!response.ok) throw new Error("Cursor sign-in could not start. Run cursor-agent login in your terminal.")
        const status = await response.json()
        if (status.state === "succeeded") { setMessage("Cursor CLI sign-in completed. You can now use Cursor Agent in chat."); return }
        if (status.state === "failed") throw new Error("Cursor sign-in was not completed. Try again.")
        if (!opened && typeof status.authUrl === "string") {
          const url = new URL(status.authUrl)
          if (!["https://cursor.com", "https://www.cursor.com"].includes(url.origin) || url.username || url.password) throw new Error("Invalid Cursor sign-in link")
          opened = true
          await openNovaExternal(url.href)
          setMessage("Finish signing in to Cursor in your browser, then return to Nova.")
        }
        await new Promise(resolve => setTimeout(resolve, 1500))
      }
      throw new Error("Cursor sign-in timed out. Try again.")
    } catch (cause) {
      if (!abort.signal.aborted) setMessage(cause instanceof Error ? cause.message : "Cursor sign-in failed")
    } finally { if (controller.current === abort && !abort.signal.aborted) setPending(false) }
  }

  return <div className="border-b border-white/[0.07] px-4 py-3 text-[12px]">
    <div className="flex items-center justify-between gap-3"><p className="text-[#999]">Cursor uses its own CLI sign-in. If chat asks for authentication, sign in here.</p><button type="button" onClick={() => void signIn()} className="shrink-0 rounded-md border border-white/[0.08] px-2.5 py-1 text-[#d4d4d8] hover:bg-white/5">{pending ? "Restart Cursor sign-in" : "Sign in to Cursor"}</button></div>
    {message ? <p role="status" className="mt-2 text-[#999]">{message}</p> : null}
  </div>
}
