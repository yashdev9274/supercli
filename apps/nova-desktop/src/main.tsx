import { useEffect, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "next-themes"
import { Toaster } from "sonner"
import { getCurrentWindow } from "@tauri-apps/api/window"

import { NovaApp } from "../../web/modules/nova-web/nova-app"
import { NovaLogin } from "../../web/modules/nova-web/nova-login"
import { listSessions } from "../../web/modules/nova-web/api"
import type { AgentSessionSummary } from "../../web/modules/nova-web/types"
import "./styles.css"
import { useSession } from "./adapters/auth"
import { installDesktopPlatform } from "./platform"

installDesktopPlatform()
const queryClient = new QueryClient()

function DesktopTitleBar() {
  return (
    <div
      onMouseDown={event => {
        if (event.button === 0) void getCurrentWindow().startDragging()
      }}
      className="h-10 shrink-0 cursor-default border-b border-white/[0.06] bg-[#0c0c0d]"
    />
  )
}

function DesktopShell({ children }: { children: ReactNode }) {
  return (
    <div className="desktop-shell flex h-dvh flex-col bg-[#0c0c0d]">
      <style>{`
        .desktop-shell .h-dvh { height: calc(100dvh - 2.5rem); }
        .desktop-shell .min-h-dvh { min-height: calc(100dvh - 2.5rem); }
      `}</style>
      <DesktopTitleBar />
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </div>
  )
}

function DesktopApp() {
  const { data, isPending, error: authError } = useSession()
  const [sessions, setSessions] = useState<AgentSessionSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!data) return
    let active = true
    void listSessions().then(result => { if (active) { setSessions(result.sessions); setError(null) } }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "Could not load threads") })
    return () => { active = false }
  }, [data, retry])
  if (error || authError) return <DesktopShell><main className="flex h-full min-h-0 flex-col items-center justify-center gap-4 bg-[#0c0c0d] p-8 text-white"><p role="alert">{error ?? authError}</p><button onClick={() => { if (authError) window.location.reload(); else setRetry(n => n + 1) }}>Retry</button></main></DesktopShell>
  if (!data && !isPending) return <DesktopShell><NovaLogin /></DesktopShell>
  if (!data || !sessions) return <DesktopShell><main className="h-full bg-[#0c0c0d]" role="status" aria-label="Loading Nova" /></DesktopShell>
  return <DesktopShell><NovaApp initialSessions={sessions} user={data.user} /></DesktopShell>
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange><DesktopApp /><Toaster /></ThemeProvider></QueryClientProvider>)
