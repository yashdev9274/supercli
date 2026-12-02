import { StrictMode, useCallback, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { getCurrentWindow } from "@tauri-apps/api/window"
import type { DesktopProject, DesktopRunStatus, DesktopUserAttachment } from "@super/nova/desktop"
import type { DesktopProviderSelection } from "@super/nova/desktop-providers"
import { findWorkspacePatchProposal } from "@super/nova/workspace-patch"
import { WorkspacePanel, type WorkspaceDetails } from "./workspace-panel"
import { Bot, ChevronDown, CircleCheck, FolderOpen, GitPullRequest, Link2, LoaderCircle, MessageSquare, MoreHorizontal, PanelLeft, PanelRight, Pencil, Plus, Search, Settings2, Sparkles, X, Zap } from "lucide-react"

import { PreferencesProvider, useDesktopPreferences } from "./preferences"
import { Composer } from "./composer"
import { MessageContent } from "./message-content"
import { ProviderSettings } from "./provider-settings"
import { WorkspaceSetup, type WorkspaceChoice } from "./workspace-setup"
import { FeatureViews, type FeatureView } from "./feature-views"
import { CANCEL_LOGIN_MUTATION, CREATE_SESSION_MUTATION, graphqlRequest, POLL_LOGIN_MUTATION, SESSIONS_QUERY, SESSION_HISTORY_QUERY, SESSION_RUN_QUERY, START_LOGIN_MUTATION, START_TURN_MUTATION, STOP_TURN_MUTATION, TURN_EVENTS_QUERY } from "./graphql"

import "./styles.css"
import "./desktop-shell.css"

type Health = { service: string; protocolVersion: number; status: string; instanceId?: string }
type Connection = { kind: "connecting" } | { kind: "ready" } | { kind: "error"; message: string }
type Session = { id: string; objective: string; status: string; updatedAt: string; activeRunId: string | null }
type SessionList = { state: "ready" | "sign-in-required" | "unavailable"; sessions: Session[] }
type SessionHistory = { state: "ready" | "sign-in-required" | "unavailable"; messages: Array<{ id: string; role: string; content: string; sequence: number }>; activities: Array<{ id: string; sequence: number; type: string; status: string; title: string | null; body: string | null }>; hasMore: boolean; nextSequence: number }
type View = "threads" | FeatureView
type Login = { state: "idle" | "pending" | "authenticated" | "expired" | "denied" | "unavailable" | "busy"; userCode: string | null; interval: number }
type Turn = { proposal?: string; canCancelHosted?: boolean; cancellationRequested?: boolean; runStatus?: DesktopRunStatus; execution?: string; reconnectAttempts?: number; toolResults?: string[]; sessionId: string; runId: string; next: number; prompt: string; text: string; status: string; done: boolean; error: string }
type TurnPage = { canCancelHosted?: boolean; status: DesktopRunStatus | null; state: string; next: number; done: boolean; events: Array<{ type: string; content: string | null; message: string | null; phase: string | null; reason: string | null }> }
const NAVIGATION = [
  { id: "threads", label: "Threads", icon: MessageSquare },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "automations", label: "Automations", icon: Zap },
  { id: "pulls", label: "Pull requests", icon: GitPullRequest },
  { id: "approvals", label: "Approvals", icon: CircleCheck },
  { id: "connections", label: "Connections", icon: Link2 },
  { id: "more", label: "More", icon: MoreHorizontal },
] as const
function App() {
  const { preferences } = useDesktopPreferences()
  const [webError, setWebError] = useState("")
  async function openWebWorkspace() {
    setWebError("")
    try { await invoke("open_nova_web") }
    catch { setWebError("Could not open Nova Web. Check the desktop installation and try again.") }
  }
  const [connection, setConnection] = useState<Connection>({ kind: "connecting" })
  const [projects, setProjects] = useState<DesktopProject[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [workspaceChoice, setWorkspaceChoice] = useState<WorkspaceChoice>({ mode: "current" })
  useEffect(() => setWorkspaceChoice({ mode: "current" }), [selected])
  const [projectError, setProjectError] = useState("")
  const [sessions, setSessions] = useState<SessionList | null>(null)
  const [sessionsRefresh, setSessionsRefresh] = useState(0)
  const [activeSession, setActiveSession] = useState<Session | null>(null)
  const activeSessionId = useRef<string | null>(null)
  const serviceInstance = useRef<string | undefined>(undefined)
  activeSessionId.current = activeSession?.id ?? null
  const [history, setHistory] = useState<SessionHistory | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [historyError, setHistoryError] = useState("")
  const [historyRevision, setHistoryRevision] = useState(0)
  const [turn, setTurn] = useState<Turn | null>(null)
  const [view, setView] = useState<View>("threads")
  const [search, setSearch] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [workspaceOpen, setWorkspaceOpen] = useState(false)
  const [incomingProposal, setIncomingProposal] = useState<{ sessionId: string; id: number; text: string } | null>(null)
  const [workspace, setWorkspace] = useState<WorkspaceDetails | null>(null)
  const [workspaceLoading, setWorkspaceLoading] = useState(false)
  const [workspaceError, setWorkspaceError] = useState("")
  const [workspaceRevision, setWorkspaceRevision] = useState(0)
  const [draft, setDraft] = useState("")
  const [provider, setProvider] = useState<DesktopProviderSelection>({ provider: "supercode", model: "deepseek-v4-flash" })
  const [attachments, setAttachments] = useState<DesktopUserAttachment[]>([])
  useEffect(() => { setAttachments([]) }, [activeSession?.id])
  const [mode, setMode] = useState<"chat" | "plan" | "agent">("chat")
  useEffect(() => setProvider({ provider: "supercode", model: preferences.defaultModel }), [preferences.defaultModel])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState("")
  const [login, setLogin] = useState<Login>({ state: "idle", userCode: null, interval: 5 })
  const [loginBusy, setLoginBusy] = useState(false)
  const checkConnection = useCallback(async () => {
    setConnection({ kind: "connecting" })
    if (!isTauri()) {
      setConnection({ kind: "error", message: "Open Nova in the desktop app to connect to Supercode." })
      return
    }
    try {
      const health = await invoke<Health>("service_status")
      if (serviceInstance.current && health.instanceId !== serviceInstance.current) {
        setProjects([])
        setSelected(null)
        setWorkspace(null)
        setWorkspaceRevision((value) => value + 1)
      }
      serviceInstance.current = health.instanceId
      setConnection({ kind: "ready" })
    } catch (error) {
      setConnection({ kind: "error", message: String(error) })
    }
  }, [])

  useEffect(() => { void checkConnection() }, [checkConnection])
  useEffect(() => {
    if (connection.kind !== "ready") return
    let active = true
    const timer = window.setInterval(() => {
      void invoke<Health>("service_status").then((health) => {
        if (!active) return
        if (serviceInstance.current && health.instanceId !== serviceInstance.current) {
          setProjects([])
          setSelected(null)
          setWorkspace(null)
          setWorkspaceRevision((value) => value + 1)
          setSessionsRefresh((value) => value + 1)
        }
        serviceInstance.current = health.instanceId
      }).catch((error) => { if (active) setConnection({ kind: "error", message: String(error) }) })
    }, 12_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [connection.kind])
  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setView("threads")
        setActiveSession(null)
      }
    }
    window.addEventListener("keydown", handleShortcut)
    return () => window.removeEventListener("keydown", handleShortcut)
  }, [])
  useEffect(() => {
    if (connection.kind !== "ready") return
    let active = true
    void graphqlRequest<{ sessions: SessionList }>(SESSIONS_QUERY).then((result) => {
      if (active) setSessions(result.sessions)
    }).catch(() => {
      if (active) setSessions({ state: "unavailable", sessions: [] })
    })
    return () => { active = false }
  }, [connection.kind, sessionsRefresh])
  useEffect(() => {
    if (!activeSession) return
    let active = true
    setHistory(null)
    setHistoryError("")
    void graphqlRequest<{ sessionHistory: SessionHistory }>(SESSION_HISTORY_QUERY, { id: activeSession.id }).then((result) => {
      if (active) setHistory(result.sessionHistory)
    }).catch(() => {
      if (active) setHistory({ state: "unavailable", messages: [], activities: [], hasMore: false, nextSequence: 0 })
    })
    return () => { active = false }
  }, [activeSession, historyRevision])

  useEffect(() => {
    if (!turn || turn.done) return
    let active = true
    const timer = window.setTimeout(() => {
      void graphqlRequest<{ turnEvents: TurnPage }>(TURN_EVENTS_QUERY, { runId: turn.runId, after: turn.next }).then(({ turnEvents }) => {
        if (!active) return
        if (turnEvents.state !== "ready") {
          setTurn((current) => current?.runId === turn.runId ? { ...current, done: true, error: "This run is unavailable. Check your sign-in and thread history before retrying." } : current)
          return
        }
        setTurn((current) => {
          if (!current || current.runId !== turn.runId) return current
          let text = current.text
          let status = current.status
          let proposal = current.proposal
          const toolResults = [...(current.toolResults ?? [])]
          let error = current.reconnectAttempts ? "" : current.error
          for (const event of turnEvents.events) {
            if (event.type === "status" && event.phase === "file-proposals" && event.content) proposal = event.content
            if (event.type === "text") text += event.content ?? ""
            if (event.type === "status" && event.phase === "tool-result" && event.message) toolResults.push(event.message)
            else if (event.type === "status") status = event.message ?? status
            if (event.type === "error") error = event.message ?? "Turn failed"
            if (event.type === "finish") status = ({
              completed: "Completed", cancelled: "Local task stopped", interrupted: "Interrupted — inspect the saved activity before retrying",
              "shutdown-unconfirmed": "Local agent shutdown could not be confirmed",
              "observation-stopped": "Stopped viewing — the hosted task may still be running",
              "awaiting-input": "Waiting for your input", awaiting_input: "Waiting for your input", failed: "Failed",
            } as Record<string, string>)[event.reason ?? ""] ?? event.reason ?? "Finished"
          }
          return { ...current, text, status, proposal, toolResults, error, reconnectAttempts: 0, runStatus: turnEvents.status ?? current.runStatus, canCancelHosted: turnEvents.canCancelHosted, next: turnEvents.next, done: turnEvents.done }
        })
        if (turnEvents.done) { setHistoryRevision((value) => value + 1); setWorkspaceRevision((value) => value + 1) }
      }).catch(() => { if (active) setTurn((current) => current?.runId === turn.runId ? { ...current, reconnectAttempts: Math.min(5, (current.reconnectAttempts ?? 0) + 1), error: "Connection lost. Reconnecting to the saved event cursor…" } : current) })
    }, Math.min(15_000, 800 * 2 ** (turn.reconnectAttempts ?? 0)))
    return () => { active = false; window.clearTimeout(timer) }
  }, [turn])

  useEffect(() => {
    if (connection.kind !== "ready") return
    let active = true
    void graphqlRequest<{ projects: DesktopProject[] }>("{ projects { id name path isGit } }")
      .then(({ projects }) => { if (active) setProjects(projects) })
      .catch(() => { if (active) setProjectError("Couldn’t load project grants. Reopen your project.") })
    const changed = () => {
      void graphqlRequest<{ projects: DesktopProject[] }>("{ projects { id name path isGit } }")
        .then(({ projects }) => { if (active) setProjects(projects) }).catch(() => {})
    }
    window.addEventListener("nova-project-grants-changed", changed)
    return () => { active = false; window.removeEventListener("nova-project-grants-changed", changed) }
  }, [connection.kind])

  const sessionId = activeSession?.id
  useEffect(() => {
    if (!sessionId || connection.kind !== "ready") return
    let active = true
    void graphqlRequest<{ sessionRun: { runId: string; prompt: string; execution: string; status: DesktopRunStatus } | null }>(SESSION_RUN_QUERY, { sessionId })
      .then(({ sessionRun }) => {
        if (!active || !sessionRun) return
        setTurn((current) => current && (!current.done || current.runId === sessionRun.runId) ? current : {
          sessionId, runStatus: sessionRun.status, execution: sessionRun.execution, runId: sessionRun.runId, next: 0, prompt: sessionRun.prompt, text: "", status: "Recovering saved activity…", done: false, error: "",
        })
      }).catch(() => { /* Hosted history remains available if local recovery fails. */ })
    return () => { active = false }
  }, [sessionId, connection.kind])
  useEffect(() => {
    const changed = () => {
      setActiveSession(null)
      setSelected(null)
      setProjects([])
      setHistory(null)
      setTurn(null)
      setWorkspace(null)
      setSessions(null)
      setSessionsRefresh((value) => value + 1)
    }
    window.addEventListener("nova-account-changed", changed)
    return () => window.removeEventListener("nova-account-changed", changed)
  }, [])
  useEffect(() => {
    setWorkspace(null)
    setWorkspaceError("")
    if (!sessionId) { setWorkspaceLoading(false); return }
    let active = true
    setWorkspaceLoading(true)
    void graphqlRequest<{ workspace: WorkspaceDetails | null }>(`query Workspace($sessionId: ID!) { workspace(sessionId: $sessionId) { workspaceId projectId threadId path branch sourceRef baseSha mode paths diff diffTruncated pendingPatch { id state paths } files { path status } } }`, { sessionId })
      .then(({ workspace }) => { if (active) setWorkspace(workspace) })
      .catch(() => { if (active) setWorkspaceError("Couldn’t verify this workspace. Reopen the original project and refresh.") })
      .finally(() => { if (active) setWorkspaceLoading(false) })
    return () => { active = false }
  }, [sessionId, workspaceRevision])

  async function loadMoreHistory() {
    if (!activeSession || !history?.hasMore || loadingMore) return
    const id = activeSession.id
    const after = history.nextSequence
    setLoadingMore(true)
    setHistoryError("")
    try {
      const result = await graphqlRequest<{ sessionHistory: SessionHistory }>(SESSION_HISTORY_QUERY, { id, after })
      if (activeSessionId.current !== id) return
      if (result.sessionHistory.state !== "ready") throw new Error("Couldn’t load more messages.")
      setHistory((current) => {
        if (!current || current.nextSequence !== after) return current
        const known = new Set(current.messages.map((message) => message.id))
        const knownActivities = new Set(current.activities.map((activity) => activity.id))
        return { ...result.sessionHistory, messages: [...current.messages, ...result.sessionHistory.messages.filter((message) => !known.has(message.id))], activities: [...current.activities, ...result.sessionHistory.activities.filter((activity) => !knownActivities.has(activity.id))] }
      })
    } catch { if (activeSessionId.current === id) setHistoryError("Couldn’t load more messages. Try again.") }
    finally { setLoadingMore(false) }
  }
  useEffect(() => {
    if (login.state !== "pending") return
    let active = true
    const timer = window.setTimeout(() => {
      void graphqlRequest<{ pollLogin: Login }>(POLL_LOGIN_MUTATION).then(({ pollLogin }) => {
        if (!active) return
        setLogin(pollLogin)
        if (pollLogin.state === "authenticated") {
          setSessionsRefresh((value) => value + 1)
          void getCurrentWindow().show().then(() => getCurrentWindow().setFocus()).catch(() => {})
        }
      }).catch(() => { if (active) setLogin({ state: "unavailable", userCode: null, interval: 5 }) })
    }, Math.max(1, login.interval) * 1000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [login])

  async function signIn() {
    setLoginBusy(true)
    try {
      const result = await graphqlRequest<{ startLogin: Login }>(START_LOGIN_MUTATION)
      setLogin(result.startLogin)
    } catch { setLogin({ state: "unavailable", userCode: null, interval: 5 }) }
    finally { setLoginBusy(false) }
  }

  async function cancelSignIn() {
    setLogin({ state: "idle", userCode: null, interval: 5 })
    try { await graphqlRequest(CANCEL_LOGIN_MUTATION) } catch { /* The local service may have stopped. */ }
  }

  async function addProject() {
    setProjectError("")
    try {
      const project = await invoke<DesktopProject | null>("open_project")
      if (!project) return
      setProjects((current) => [project, ...current.filter((item) => item.id !== project.id)])
      if (!project.isGit) {
        setSelected(project.id)
        setActiveSession(null)
        setProjectError("Initialize Git below before starting a thread.")
        return
      }
      if (activeSession && workspaceError) {
        setSelected(null)
        setWorkspaceRevision((value) => value + 1)
        return
      }
      setSelected(project.id)
      setActiveSession(null)
    } catch {
      setProjectError("Couldn’t grant access to this project. Check the folder and try again.")
    }
  }

  async function startTurn(sessionId: string, content: string) {
    if (!provider.model) throw new Error("Select a model for this provider before sending.")
    const result = await graphqlRequest<{ startTurn: { state: string; runId: string | null } }>(START_TURN_MUTATION, { sessionId, content, model: provider.model, provider: provider.provider, effort: provider.effort, mode, userAttachments: attachments })
    if (result.startTurn.state === "sign-in-required") throw new Error("Sign in with GitHub, then try again.")
    if (result.startTurn.state === "identity-unavailable") throw new Error("Couldn’t verify your account. Reconnect and retry; no turn was started.")
    if (result.startTurn.state !== "started" || !result.startTurn.runId) throw new Error("Couldn’t start the turn. Check the thread before retrying.")
    setTurn({ runStatus: "running", sessionId, runId: result.startTurn.runId, next: 0, prompt: content, text: "", status: "Starting…", done: false, error: "" })
    setDraft("")
    setAttachments([])
  }

  async function sendMessage() {
    if (!draft.trim() || creating || (turn && !turn.done)) return
    setCreating(true)
    setCreateError("")
    try {
      const content = draft.trim()
      if (activeSession && (workspaceLoading || workspaceError)) throw new Error("Verify this thread's workspace before sending. Reopen its project and refresh if needed.")
      if (mode === "agent" && !selected && !workspace) throw new Error("Choose a project before starting Agent mode.")
      if (selected && !projects.find((project) => project.id === selected)?.isGit) throw new Error("Initialize Git before starting a project thread.")
      let session = activeSession
      if (!session) {
        const result = await graphqlRequest<{ createSession: { state: string; session: Session | null } }>(CREATE_SESSION_MUTATION, { objective: content })
        if (result.createSession.state === "sign-in-required") throw new Error("Sign in with GitHub, then try again.")
        if (result.createSession.state !== "ready" || !result.createSession.session) throw new Error("The request did not complete. Check your thread list before trying again.")
        const created = result.createSession.session
        session = created
        setSessions((current) => ({ state: "ready", sessions: [created, ...(current?.sessions ?? []).filter((item) => item.id !== created.id)] }))
        setActiveSession(session)
      }
      if (selected) {
        await graphqlRequest("mutation BindWorkspace($sessionId: ID!, $projectId: ID!, $mode: String, $sourceRef: String, $newBranch: String) { bindWorkspace(sessionId: $sessionId, projectId: $projectId, mode: $mode, sourceRef: $sourceRef, newBranch: $newBranch) { workspaceId } }", { sessionId: session.id, projectId: selected, ...workspaceChoice })
        setWorkspaceRevision((value) => value + 1)
      }
      await startTurn(session.id, content)
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Could not create thread. Check your thread list before trying again.")
    } finally {
      setCreating(false)
    }
  }

  useEffect(() => {
    const started = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId: string; runId: string; prompt: string }>).detail
      if (detail.sessionId !== activeSessionId.current) return
      setTurn({ ...detail, runStatus: "running", execution: "local-codex", next: 0, text: "", status: "Starting local agent…", done: false, error: "" })
    }
    window.addEventListener("nova-local-task-started", started)
    return () => window.removeEventListener("nova-local-task-started", started)
  }, [])

  async function stopTurn() {
    if (!turn || turn.done || turn.sessionId !== activeSession?.id) return
    try { await graphqlRequest(STOP_TURN_MUTATION, { runId: turn.runId }) }
    catch { setCreateError("Couldn’t confirm the stop request. Check the task status before retrying.") }
  }

  async function cancelHostedTurn() {
    if (!turn || !turn.canCancelHosted || turn.cancellationRequested) return
    const runId = turn.runId
    setTurn((current) => current?.runId === runId ? { ...current, cancellationRequested: true } : current)
    try {
      const { cancelHostedTurn: result } = await graphqlRequest<{ cancelHostedTurn: { state: string; status: string | null } }>("mutation($runId: ID!) { cancelHostedTurn(runId: $runId) { state status } }", { runId })
      if (result.state === "unavailable") throw new Error("Cancellation request could not be confirmed")
      setTurn((current) => current?.runId === runId ? { ...current, status: result.state === "requested" ? "Cancellation requested; waiting for the hosted run to finish." : `Hosted run status: ${result.status ?? "unknown"}` } : current)
    } catch {
      setTurn((current) => current?.runId === runId ? { ...current, cancellationRequested: false, error: "Cancellation could not be confirmed. Check the run before retrying." } : current)
    }
  }

  const otherThreadRunning = Boolean(turn && !turn.done && turn.sessionId !== activeSession?.id)
  const selectedProject = projects.find((project) => project.id === selected)
  const visibleSessions = sessions?.sessions.filter((session) => session.objective.toLowerCase().includes(search.toLowerCase())) ?? []
  const timeline = history ? [...history.messages.map((message) => ({ kind: "message" as const, ...message })), ...history.activities.map((activity) => ({ kind: "activity" as const, ...activity }))].sort((a, b) => a.sequence - b.sequence) : []
  const currentTitle = view === "threads" ? (activeSession?.objective ?? "New thread") : view === "pulls" ? "Pull requests" : view.charAt(0).toUpperCase() + view.slice(1)
  function newThread() {
    setView("threads")
    setActiveSession(null)
  }

  return (
    <main className="app-shell">
      <nav className="rail" aria-label="Main navigation">
        <button className="mark" onClick={newThread} aria-label="Nova home" title="Nova home"><Sparkles size={19} strokeWidth={1.7} /></button>
        <div className="rail-items">{NAVIGATION.map((item) => <button key={item.id} className={`rail-button ${view === item.id ? "active" : ""}`} onClick={() => setView(item.id)} aria-label={item.label} aria-current={view === item.id ? "page" : undefined} title={item.label}><item.icon size={18} strokeWidth={1.6} /></button>)}</div>
        <button className={`rail-button rail-settings ${view === "settings" ? "active" : ""}`} onClick={() => setView("settings")} aria-label="Settings" title="Settings" aria-current={view === "settings" ? "page" : undefined}><Settings2 size={18} strokeWidth={1.6} /></button>
      </nav>

      {sidebarOpen && <aside className="sidebar" aria-label="Projects and threads">
        <div className="sidebar-head"><button className="sidebar-brand" onClick={newThread}>Nova</button><div className="head-actions"><button className="icon-button" onClick={() => setSearchOpen(!searchOpen)} aria-label="Search threads" title="Search threads"><Search size={15} /></button><button className="icon-button" onClick={() => setSidebarOpen(false)} aria-label="Collapse sidebar" title="Collapse sidebar"><PanelLeft size={15} /></button></div></div>
        <button className="new-thread" onClick={newThread}><Pencil size={15} /> New thread <span>⌘ K</span></button>
        {sessions?.state === "sign-in-required" && login.state !== "pending" && <button className="sign-in-button" onClick={() => void signIn()} disabled={loginBusy || connection.kind !== "ready"}>{loginBusy ? "Opening browser…" : "Sign in with GitHub"}</button>}
        {login.state === "pending" && <div className="login-card" role="status"><strong>Finish signing in</strong><span>Approve Nova in your browser. If asked, enter this code:</span><code>{login.userCode}</code><button onClick={() => void cancelSignIn()}>Cancel</button></div>}
        {["expired", "denied", "unavailable"].includes(login.state) && <div className="login-error" role="alert">{login.state === "expired" ? "Sign-in expired. Please try again." : login.state === "denied" ? "Sign-in was denied or expired." : "Couldn’t start sign-in. Please try again."}</div>}
        {searchOpen && <div className="thread-search"><Search size={14} /><input aria-label="Search threads" placeholder="Search threads" value={search} onChange={(event) => setSearch(event.target.value)} /><button className="icon-button" aria-label="Close search" onClick={() => { setSearchOpen(false); setSearch("") }}><X size={13} /></button></div>}
        <div className="sidebar-scroll">
          <div className="sidebar-section"><span>Projects</span><button className="icon-button" onClick={() => void addProject()} aria-label="Open project" title="Open project"><Plus size={15} /></button></div>
          {projects.length === 0 ? <button className="add-project" onClick={() => void addProject()}><FolderOpen size={15} /> Open a project</button> : <div className="project-list">{projects.map((project) => <button key={project.id} className={`project-row ${selected === project.id && !activeSession && view === "threads" ? "selected" : ""}`} title={project.path} onClick={() => { setSelected(project.id); setActiveSession(null); setView("threads") }}><FolderOpen size={15} /><span>{project.name}</span></button>)}</div>}
          {projectError && <p className="project-error" role="alert">{projectError}</p>}
          <div className="sidebar-section threads-heading"><span>Threads</span><span className="thread-count">{sessions?.state === "ready" ? sessions.sessions.length : ""}</span></div>
          {!sessions ? <div className="sidebar-note">{connection.kind === "error" ? "Connect to Supercode to load threads." : "Loading threads…"}</div> : sessions.state === "sign-in-required" || sessions.state === "unavailable" ? <div className="sidebar-note">{sessions.state === "sign-in-required" ? "Sign in to see your Nova threads." : "Threads are unavailable. Check your connection."}<br /><button className="retry session-retry" onClick={() => { setSessions(null); setSessionsRefresh((value) => value + 1) }}>Retry</button></div> : sessions.sessions.length === 0 ? <div className="sidebar-note">Your conversations will appear here.</div> : visibleSessions.length === 0 ? <div className="sidebar-note">No matching threads.</div> : <div className="session-list" aria-label="Recent conversations">{visibleSessions.map((session) => <button className={`session-row ${activeSession?.id === session.id && view === "threads" ? "selected" : ""}`} key={session.id} title={session.objective} onClick={() => { setSelected(null); setActiveSession(session); setView("threads") }}><MessageSquare size={14} /><span>{session.objective}</span>{session.activeRunId && <span className="session-active" aria-label="Running" />}</button>)}</div>}
        </div>
        <div className="web-workspace-launch"><button className="secondary-action" onClick={() => void openWebWorkspace()}>Open Nova Web workspace</button><p>Full Web interface and account. Sign in in the workspace window.</p>{webError && <p role="alert">{webError}</p>}</div>
        <div className="sidebar-footer"><span className={`status-dot ${connection.kind}`} /><span>{connection.kind === "ready" ? "Supercode connected" : connection.kind === "connecting" ? "Connecting to Supercode" : "Supercode unavailable"}</span>{connection.kind === "error" && <button onClick={() => void checkConnection()}>Retry</button>}</div>
      </aside>}

      <section className="workspace" aria-label="Nova workspace">
        <header className="topbar"><div className="breadcrumb">{!sidebarOpen && <button className="icon-button" onClick={() => setSidebarOpen(true)} aria-label="Expand sidebar"><PanelLeft size={16} /></button>}<span>Workspace</span><span className="slash">/</span><strong title={currentTitle}>{currentTitle}</strong></div><div className="topbar-actions"><span className="preview-label">DESKTOP PREVIEW</span>{view === "threads" && <button className={`icon-button ${workspaceOpen ? "active" : ""}`} onClick={() => setWorkspaceOpen(!workspaceOpen)} aria-label={workspaceOpen ? "Close workspace panel" : "Open workspace panel"} title="Workspace panel"><PanelRight size={16} /></button>}</div></header>
        <div className="workspace-body"><div className="main-surface">{view !== "threads" ? <FeatureViews view={view} onNavigate={setView} /> : activeSession ? <div className="thread-layout"><div className="conversation"><div className="conversation-inner"><h2>{activeSession.objective}</h2>{!history ? <p className="conversation-hint">Loading conversation…</p> : history.state !== "ready" ? <p className="conversation-hint">Couldn’t load this conversation. Check your sign-in and connection.</p> : <><div className="message-list">{timeline.length === 0 ? <p className="conversation-hint">No messages yet.</p> : timeline.map((entry) => entry.kind === "message" ? <article className="message" key={`message:${entry.id}`}><div className="message-role">{entry.role === "assistant" ? "NOVA" : entry.role.toUpperCase()}</div>{entry.role === "assistant" ? <MessageContent content={entry.content} /> : <div className="message-content">{entry.content}</div>}</article> : <article className="activity-entry" key={`activity:${entry.id}`}><div><strong>{entry.title || entry.type.replaceAll("_", " ")}</strong><span>{entry.status}</span></div>{entry.body && <p>{entry.body}</p>}</article>)}</div>{history.hasMore && <button className="retry history-more" disabled={loadingMore} onClick={() => void loadMoreHistory()}>{loadingMore ? "Loading…" : "Load more history"}</button>}{historyError && <p className="conversation-hint" role="alert">{historyError}</p>}{turn?.sessionId === activeSession.id && (!turn.done || turn.error || turn.proposal || turn.execution === "local-codex") && <div className="live-turn"><article className="message"><div className="message-role">YOU</div><div className="message-content">{turn.prompt}</div></article><article className="message"><div className="message-role">NOVA</div><MessageContent content={turn.text || turn.status} />{turn.execution === "local-codex" && <p className="conversation-hint" role="status">Local Codex · {turn.status}</p>}{Boolean(turn.toolResults?.length) && <details><summary>Command results ({turn.toolResults?.length})</summary><ol>{turn.toolResults?.map((result, index) => <li key={index}><pre className="message-content">{result}</pre></li>)}</ol></details>}{turn.execution !== "local-codex" && turn.cancellationRequested && <p className="conversation-hint" role="status">{turn.status}</p>}{turn.execution !== "local-codex" && !turn.done && turn.canCancelHosted && <button className="secondary-action" disabled={turn.cancellationRequested} onClick={() => void cancelHostedTurn()}>{turn.cancellationRequested ? "Cancellation requested" : "Request hosted cancellation"}</button>}{turn.done && turn.runStatus === "completed" && workspace?.threadId === turn.sessionId && (turn.proposal || findWorkspacePatchProposal(turn.text)) && <button className="secondary-action" onClick={() => { const text = turn.proposal || findWorkspacePatchProposal(turn.text); if (text) { setIncomingProposal({ sessionId: turn.sessionId, id: Date.now(), text }); setWorkspaceOpen(true) } }}>Review proposed changes</button>}{turn.error && <p className="create-error" role="alert">{turn.error}</p>}</article></div>}</>}</div></div><div className="thread-composer"><details><summary>Model and provider</summary><ProviderSettings value={provider} onChange={setProvider} disabled={creating || Boolean(turn && !turn.done)} /></details><Composer key={activeSession?.id ?? "home"} attachments={attachments} onAttachmentsChange={setAttachments} blocked={otherThreadRunning ? "A run is active in another thread. Return to that thread to stop it or wait for it to finish." : activeSession ? workspaceLoading ? "Verifying this thread’s workspace…" : workspaceError ? "Workspace unavailable. Reopen the original project and refresh before sending." : "" : ""} draft={draft} onChange={setDraft} mode={mode} onModeChange={setMode} projectContext={Boolean(selected || workspace)} compact creating={creating || Boolean(turn && !turn.done)} onCreate={() => void sendMessage()} stopKind={turn?.execution === "local-codex" ? "local" : "cloud"} stopping={turn?.runStatus === "stopping"} onStop={turn && !turn.done && turn.sessionId === activeSession?.id ? () => void stopTurn() : undefined} />{createError && <p className="create-error" role="alert">{createError}</p>}</div></div> : <div className="home-screen"><div className="home-inner"><div className="home-mark"><Sparkles size={23} strokeWidth={1.5} /></div><h1>What should we work on?</h1><p>Think it through, build it, and bring your ideas to life.</p><div className="home-context"><button onClick={() => void addProject()}><FolderOpen size={14} />{projects.find((project) => project.id === selected)?.name ?? "Choose a project"}<ChevronDown size={13} /></button><span className="context-divider" /><span><span className={`status-dot ${connection.kind}`} />{connection.kind === "ready" ? "Supercode CLI" : connection.kind === "connecting" ? "Connecting" : "Offline"}</span></div>{selectedProject && <WorkspaceSetup project={selectedProject} choice={workspaceChoice} onChange={setWorkspaceChoice} onInitialized={(project) => { setProjects((current) => current.map((item) => item.id === project.id ? project : item)); setProjectError("") }} />}<details><summary>Model and provider</summary><ProviderSettings value={provider} onChange={setProvider} disabled={creating || Boolean(turn && !turn.done)} /></details><Composer key="home" attachments={attachments} onAttachmentsChange={setAttachments} blocked={otherThreadRunning ? "A run is active in another thread. Return to that thread to stop it or wait for it to finish." : activeSession ? workspaceLoading ? "Verifying this thread’s workspace…" : workspaceError ? "Workspace unavailable. Reopen the original project and refresh before sending." : "" : ""} draft={draft} onChange={setDraft} mode={mode} onModeChange={setMode} projectContext={Boolean(selected || workspace)} creating={creating || Boolean(turn && !turn.done)} onCreate={() => void sendMessage()} stopKind={turn?.execution === "local-codex" ? "local" : "cloud"} stopping={turn?.runStatus === "stopping"} onStop={undefined} />{createError && <p className="create-error" role="alert">{createError}</p>}{selected && <p className="create-error">This project workspace will be shared with Nova when you send. Up to eight small text files are sent to the cloud model.</p>}<div className="suggestions"><button onClick={() => setDraft("Help me understand this project")}>Understand this project</button><button onClick={() => setDraft("Review the current changes and flag any issues")}>Review my changes</button><button onClick={() => setDraft("Create a plan for my next feature")}>Plan a feature</button></div></div></div>}</div>
        {view === "threads" && workspaceOpen && <WorkspacePanel incomingProposal={incomingProposal} workspace={workspace} loading={workspaceLoading} error={workspaceError} onRefresh={() => setWorkspaceRevision((value) => value + 1)} onClose={() => setWorkspaceOpen(false)} />}</div>
        <footer className="bottom-bar"><span>Nova Desktop</span><span>Powered by Supercode CLI</span></footer>
      </section>
    </main>
  )
}

const root = document.getElementById("root")
if (!root) throw new Error("Missing application root")
createRoot(root).render(<StrictMode><PreferencesProvider><App /></PreferencesProvider></StrictMode>)
