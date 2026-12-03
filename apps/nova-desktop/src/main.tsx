import { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ThemeProvider } from "next-themes"
import { Toaster } from "sonner"

import { NovaApp } from "../../web/modules/nova-web/nova-app"
import { NovaLogin } from "../../web/modules/nova-web/nova-login"
import { listSessions } from "../../web/modules/nova-web/api"
import type { AgentSessionSummary } from "../../web/modules/nova-web/types"
import "./styles.css"
import { useSession } from "./adapters/auth"
import { installDesktopPlatform } from "./platform"

installDesktopPlatform()
const queryClient = new QueryClient()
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
  if (error || authError) return <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#0c0c0d] p-8 text-white"><p role="alert">{error ?? authError}</p><button onClick={() => { if (authError) window.location.reload(); else setRetry(n => n + 1) }}>Retry</button></main>
  if (!data && !isPending) return <NovaLogin />
  if (!data || !sessions) return <main className="h-dvh bg-[#0c0c0d]" role="status" aria-label="Loading Nova" />
  return <NovaApp initialSessions={sessions} user={data.user} />
}
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={queryClient}><ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange><DesktopApp /><Toaster /></ThemeProvider></QueryClientProvider>)
