import { useEffect, useState } from "react"
import { invoke } from "@tauri-apps/api/core"
import type { NovaUser } from "../../../web/modules/nova-web/types"

type Session = { user: NovaUser; session: { id: string } }
let current: Session | null = null
let pending: Promise<void> | null = null
let failure: string | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(fn => fn())
export function useSession() {
  const [, render] = useState(0)
  useEffect(() => {
    const changed = () => render(n => n + 1)
    listeners.add(changed)
    void loadSession()
    return () => { listeners.delete(changed) }
  }, [])
  return { data: current, isPending: Boolean(pending), error: failure }
}
export async function loadSession() {
  if (current || pending) return pending
  pending = (async () => {
    try {
      const response = await fetch("/desktop/session")
      const body = await response.json()
      if (response.ok && body.user) { current = { user: body.user, session: { id: "desktop" } }; failure = null }
      else if (response.status !== 401) failure = body.error ?? "Nova is unavailable"
    } catch { failure = "Could not reach the local Nova service" }
    finally { pending = null; notify() }
  })()
  notify()
  return pending
}
export const signIn = { async social(_options: unknown) {
  const response = await fetch("/desktop/auth/start", { method: "POST" })
  const state = await response.json()
  if (!response.ok || typeof state.url !== "string") throw new Error(state.error ?? "Could not start sign-in")
  await invoke("open_external", { url: state.url })
  const deadline = Date.now() + 5 * 60_000
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500))
    await loadSession()
    if (current) { window.location.replace("/app"); return }
  }
  throw new Error("Sign-in expired. Return to Nova and try again.")
} }
export async function signOut() {
  const response = await fetch("/desktop/logout", { method: "POST" })
  if (!response.ok) throw new Error("Could not sign out")
  current = null; failure = null; notify()
}
