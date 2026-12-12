"use client"

import { creationAttempt, clearCreationAttempt } from "./creation-attempt"

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Menu, MessageSquare, PanelRight, X } from "@/modules/nova-web/nova-icons"
import { cn } from "@/lib/utils"
import { eveCommand, resumeEveEvents, cancelEveTurn } from "./eve-client"
import { watchCancellation } from "../nova/sessions/desktop-cancellation"
import { localAgentConnection, localAgentMessages, localAgentEnabled, connectDesktopLocalAgents } from "./local-agent-connection"
import { novaClientPlatform } from "@super/nova/client-platform"

import {
  bindSessionLocalProject,
  createSession,
  decideApproval,
  requestJson,
  beginLocalTurn,
  endLocalTurn,
  decideHarnessInteraction,
  deleteSession,
  forkSession,
  getAgent,
  getSession,
  listApprovals,
  listConnectors,
  listSessions,
  listGithubProjectBranches,
  readGithubSourceFile,
  regenerateSessionTitle,
  renameSession,
  streamTurn,
  syncSession,
  type FileProposalDto,
  type LocalProjectDto,
} from "@/modules/nova-web/api"
import {
  applyFileProposalsLocally,
  recoverProposalsFromBody,
  stripProposalTrailer,
} from "@/modules/nova-web/apply-proposals"
import { AgentHandoff } from "@/modules/nova-web/components/agent-handoff"
import { AgentsView } from "@/modules/nova-web/components/agents"
import { ApprovalsView } from "@/modules/nova-web/components/approvals"
import { AutomationsView } from "@/modules/nova-web/components/automations"
import { ConnectionsView } from "@/modules/nova-web/components/connections"
import { EmptyHome } from "@/modules/nova-web/components/home"
import { MoreView } from "@/modules/nova-web/components/more"
import { PullDetailView } from "@/modules/nova-web/components/pull-detail"
import { PullsView } from "@/modules/nova-web/components/pulls"
import { SettingsView } from "@/modules/nova-web/components/settings"
import {
  normalizeSettingsSection,
  type SettingsSectionId,
} from "@/modules/nova-web/settings-sections"
import { NovaSidebar } from "@/modules/nova-web/components/sidebar"
import { NavigationRail } from "@/modules/nova-web/components/navigation-rail"
import { NovaMark } from "@/modules/nova-web/components/timeline"
import { ThreadView } from "@/modules/nova-web/components/thread"
import { HomeWorkspacePanel } from "@/modules/nova-web/components/workspace-panel"
import { WorkspaceLayout } from "@/modules/nova-web/components/workspace-layout"
import { SideThreadGroup } from "@/modules/nova-web/components/side-thread-group"
import { CommandMenu } from "@/modules/nova-web/components/command-menu"
import { Composer } from "@/modules/nova-web/components/composer"
import {
  DEFAULT_NOVA_AGENT_MODE,
  DEFAULT_NOVA_MODEL,
  DEFAULT_NOVA_PROVIDER,
  type HarnessProvider,
  type NovaAgentMode,
  type NovaEffort,
} from "@/modules/nova-web/models"
import { parseModelSelection } from "@/modules/nova-web/model-settings"
import {
  SHORTCUTS,
  comboFromEvent,
  resolveShortcutCombo,
  useShortcutOverrides,
} from "@/modules/nova-web/shortcuts"
import { CodexCatalogContext, useAccountCodexCatalog } from "@/modules/nova-web/codex-catalog"
import { MachineSettingsContext, useAccountMachineSettings } from "@/modules/nova-web/machine-settings"
import { machineSizeSchema, type MachineSize } from "@/modules/nova/sandbox/machine-sizes"
import { resolveNovaTurnMode } from "@/modules/nova-web/resolve-mode"
import { sessionTitle } from "@/modules/nova-web/types"
import type {
  AgentSessionSummary,
  ApprovalRequest,
  ConnectorStatus,
  NovaUser,
  SessionDetail,
  TimelineActivity,
  TimelineEntry,
  WorkspaceView,
} from "@/modules/nova-web/types"
import {
  reduceWorkingSteps,
  tickWorkingSteps,
  type WorkingStep,
} from "@/modules/nova-web/working-steps"
import { serveWorkspaceReads } from "@super/nova/workspace-reader"
import { NovaComputerClient } from "./computer-client"
import { computerUseCommand } from "./computer-command"
import {
  ensureLocalWorkspaceWritable,
  getActiveLocalProjectId,
  getLocalWorkspace,
  readLocalWorkspaceFile,
  restoreLocalWorkspace,
  setVirtualProjectIndex,
  writeLocalWorkspaceFile,
  type LocalWorkspaceState,
} from "@/modules/nova-web/local-workspace"
import { useGitWorkspace } from "@/modules/nova-web/use-git-workspace"
import { useSidebarPreferences } from "@/modules/nova-web/use-sidebar-preferences"
import { workspacePublishIntent } from "@/modules/nova-web/git-workspace"
import { GitWorkspaceControls } from "@/modules/nova-web/components/git-workspace-controls"
import { AgentUsage } from "@/modules/nova-web/components/agent-usage"
import type { ProjectSelection } from "@/modules/nova-web/components/project-picker"
import type { LocalAttachment } from "@/modules/nova/attachments/contracts"
import type { NovaReference } from "@/modules/nova/references/contracts"

import { ACTIVE_REFRESH_MS, IDLE_REFRESH_MS, CONNECTOR_FRESH_MS, createRefreshGate } from "./refresh-policy"
import { useVisiblePolling } from "./use-visible-polling"

const PENDING_TURN_KEY = "nova:pending-turn"

function mergeProposals(current: FileProposalDto[], incoming: FileProposalDto[]): FileProposalDto[] {
  const map = new Map(current.map((item) => [item.path, item]))
  for (const item of incoming) map.set(item.path, item)
  return [...map.values()]
}

type PendingTurn = {
  sessionId: string
  content: string
  model: string
  provider: HarnessProvider
  effort: NovaEffort
  mode: NovaAgentMode
  machineSize?: MachineSize
  references?: NovaReference[]
  localAttachments?: LocalAttachment[]
}

type NovaAppProps = {
  initialSessions: AgentSessionSummary[]
  user: NovaUser
  initialSessionId?: string | null
  initialPullId?: string | null
  initialView?: WorkspaceView
  initialSettingsSection?: string | null
  embedded?: boolean
  parentSessionId?: string
  onSideSessionCreated?: (session: AgentSessionSummary) => void
}

function readPendingTurn(): PendingTurn | null {
  if (typeof window === "undefined") return null
  try {
    const raw = sessionStorage.getItem(PENDING_TURN_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PendingTurn
    if (!parsed?.sessionId || !parsed?.content) return null
    return parsed
  } catch {
    return null
  }
}

function writePendingTurn(turn: PendingTurn) {
  sessionStorage.setItem(PENDING_TURN_KEY, JSON.stringify(turn))
}

function clearPendingTurn() {
  sessionStorage.removeItem(PENDING_TURN_KEY)
}

function parseRoute(pathname: string): {
  view: WorkspaceView
  sessionId: string | null
  agentId: string | null
  pullId: string | null
} {
  const clean = pathname.replace(/\/nova-app-internal/g, "") || "/"
  if (clean.startsWith("/s/")) {
    return {
      view: "session",
      sessionId: clean.slice(3).split("/")[0] || null,
      agentId: null,
      pullId: null,
    }
  }
  const agentChatMatch = clean.match(/^\/agents\/([^/]+)\/chats\/([^/]+)/)
  if (agentChatMatch) {
    return {
      view: "agent-chat",
      sessionId: decodeURIComponent(agentChatMatch[2]),
      agentId: decodeURIComponent(agentChatMatch[1]),
      pullId: null,
    }
  }
  if (clean.startsWith("/pulls/")) {
    return {
      view: "pull",
      sessionId: null,
      agentId: null,
      pullId: decodeURIComponent(clean.slice("/pulls/".length).split("/")[0] || ""),
    }
  }
  if (clean.startsWith("/pulls")) return { view: "pulls", sessionId: null, agentId: null, pullId: null }
  if (clean.startsWith("/agents")) return { view: "agents", sessionId: null, agentId: null, pullId: null }
  if (clean.startsWith("/automations")) return { view: "automations", sessionId: null, agentId: null, pullId: null }
  if (clean.startsWith("/approvals")) return { view: "approvals", sessionId: null, agentId: null, pullId: null }
  if (clean.startsWith("/connections")) return { view: "connections", sessionId: null, agentId: null, pullId: null }
  if (clean.startsWith("/more")) return { view: "more", sessionId: null, agentId: null, pullId: null }
  if (clean.startsWith("/settings")) return { view: "settings", sessionId: null, agentId: null, pullId: null }
  return { view: "home", sessionId: null, agentId: null, pullId: null }
}

function mergeTimeline(
  current: TimelineEntry[],
  messages: TimelineEntry[],
  activities: TimelineEntry[],
): TimelineEntry[] {
  const map = new Map<string, TimelineEntry>()
  for (const entry of [...current, ...messages, ...activities]) {
    map.set(`${entry.kind}-${entry.id}`, entry)
  }
  return [...map.values()].sort((a, b) => a.sequence - b.sequence)
}

const subscribeHydration = () => () => {}
const clientHydrated = () => true
const serverHydrated = () => false

export function NovaApp(props: NovaAppProps) {
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated)
  if (!hydrated) return <div className={props.embedded ? "h-full min-h-0 bg-[#0e0e10]" : "h-dvh min-h-[400px] bg-[#0c0c0d]"} role="status" aria-label="Loading Nova" />
  return <NovaWorkspace {...props} />
}

function NovaWorkspace({
  initialSessions,
  user,
  initialSessionId = null,
  initialPullId = null,
  initialView = "home",
  initialSettingsSection = null,
  embedded = false,
  parentSessionId,
  onSideSessionCreated,
}: NovaAppProps) {
  const [embeddedSessionId, setEmbeddedSessionId] = useState(initialSessionId)
  const [embeddedPendingTurn, setEmbeddedPendingTurn] = useState<PendingTurn | null>(null)
  const [projectLocked, setProjectLocked] = useState(false)
  const router = useRouter()
  const pathname = usePathname()
  const search =
    typeof window !== "undefined" ? window.location.search : ""
  const settingsSection = useMemo(() => {
    const raw = initialSettingsSection
      ?? (typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("section")
        : null)
    return normalizeSettingsSection(raw)
  }, [initialSettingsSection, search])

  const route = useMemo(() => {
    if (embedded) return { view: "session" as const, sessionId: embeddedSessionId, agentId: null, pullId: null }
    const parsed = parseRoute(pathname)
    if (!pathname || pathname === "/") {
      if (initialPullId) {
        return { view: "pull" as const, sessionId: null, agentId: null, pullId: initialPullId }
      }
      return {
        view: initialSessionId ? "session" as const : initialView,
        sessionId: initialSessionId,
        agentId: null,
        pullId: null,
      }
    }
    return parsed
  }, [embedded, embeddedSessionId, pathname, initialPullId, initialSessionId, initialView])
  const selectedId = route.sessionId
  const selectedAgentId = route.agentId
  const isAgentChat = route.view === "agent-chat"

  const [refresh] = useState(() => createRefreshGate())
  const [sessions, setSessions] = useState(initialSessions)
  const [session, setSession] = useState<SessionDetail | null>(null)
  const botAgentId = (session?.id === selectedId ? session.agentId : null) ?? (isAgentChat ? selectedAgentId : null)
  const isBotConversation = Boolean(botAgentId)
  const [agentChatAgent, setAgentChatAgent] = useState<import("@/modules/nova-web/types").NovaAgent | null>(null)
  const [timeline, setTimeline] = useState<TimelineEntry[]>([])
  const [cursor, setCursor] = useState(0)
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [connectors, setConnectors] = useState<ConnectorStatus[]>([])
  const [query, setQuery] = useState("")
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true)

  useEffect(() => {
    if (!botAgentId) {
      setAgentChatAgent(null)
      return
    }
    let active = true
    void getAgent(botAgentId).then(({ agent }) => {
      if (!active) return
      setAgentChatAgent(agent)
      setProvider(agent.provider as HarnessProvider)
      setModel(agent.model)
      setEffort(agent.effort as NovaEffort)
      setAgentMode(agent.provider === "local" ? "chat" : "agent")
    }).catch(() => { if (active) setAgentChatAgent(null) })
    return () => { active = false }
  }, [botAgentId])

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`nova:sidebar:v1:${user.id}`)
      if (saved !== null) queueMicrotask(() => setDesktopSidebarOpen(saved !== "closed"))
    } catch { /* Optional preference. */ }
  }, [user.id])

  const toggleDesktopSidebar = useCallback((open: boolean) => {
    setDesktopSidebarOpen(open)
    try { localStorage.setItem(`nova:sidebar:v1:${user.id}`, open ? "open" : "closed") }
    catch { /* Optional preference. */ }
  }, [user.id])
  const [detailsOpen, setDetailsOpen] = useState(!embedded)
  const [homeWorkspaceOpen, setHomeWorkspaceOpen] = useState(false)
  const [sideThreadSignal, setSideThreadSignal] = useState(0)
  const [sideThreadFocus, setSideThreadFocus] = useState<{ parentId: string; sessionId: string } | null>(null)
  const [sideThreadRefreshSignal, setSideThreadRefreshSignal] = useState(0)
  const [commandOpen, setCommandOpen] = useState(false)
  const [shortcutOverrides] = useShortcutOverrides(user.id)
  const [draft, setDraft] = useState("")
  const [references, setReferences] = useState<NovaReference[]>([])
  const [localFiles, setLocalFiles] = useState<LocalAttachment[]>([])
  const [localProject, setLocalProject] = useState<LocalProjectDto | null>(null)
  const gitWorkspace = useGitWorkspace(user.id, selectedId, localProject?.id ?? null, !embedded && !isBotConversation, session?.githubSource)
  const { ensure: ensureGitWorkspace, client: gitClient, requestPublish } = gitWorkspace
  const [model, setModel] = useState(DEFAULT_NOVA_MODEL)
  const [provider, setProvider] = useState<HarnessProvider>(DEFAULT_NOVA_PROVIDER)
  const [effort, setEffort] = useState<NovaEffort>("low")
  const [agentMode, setAgentMode] = useState<NovaAgentMode>(DEFAULT_NOVA_AGENT_MODE)
  const modeChosenRef = useRef(false)
  const chooseAgentMode = useCallback((mode: NovaAgentMode) => {
    modeChosenRef.current = true
    setAgentMode(mode)
  }, [])
  const [streaming, setStreaming] = useState(false)
  const [streamingText, setStreamingText] = useState("")
  const [streamingUpdates, setStreamingUpdates] = useState<string[]>([])
  const [streamingToolStarted, setStreamingToolStarted] = useState(false)
  const [streamPhase, setStreamPhase] = useState<string | null>(null)
  const [workingSteps, setWorkingSteps] = useState<WorkingStep[]>([])
  const [workingSince, setWorkingSince] = useState<number | null>(null)
  const [completedWorkByRunId, setCompletedWorkByRunId] = useState<Record<string, {
    steps: WorkingStep[]
    since: number
    until: number
  }>>({})
  /** Pending / applied agent file proposals for the active thread. */
  const [fileProposals, setFileProposals] = useState<FileProposalDto[]>([])
  const [applyStatus, setApplyStatus] = useState<string | null>(null)
  const [decidingApprovalId, setDecidingApprovalId] = useState<string | null>(null)
  const [decidingInteractionId, setDecidingInteractionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [threadPrefs, updateThreadPrefs] = useSidebarPreferences(user.id)
  const [threadActionBusy, setThreadActionBusy] = useState(false)
  const [isPending, startTransition] = useTransition()
  const abortRef = useRef(false)
  const cursorRef = useRef(0)
  const streamingRef = useRef(false)
  const turnStartedRef = useRef<string | null>(null)
  const activeRunIdRef = useRef<string | null>(null)
  const localRunRef = useRef(false)
  const eveRunRef = useRef(false)
  const eveObserverRef = useRef<AbortController | null>(null)
  const workingSinceRef = useRef<number | null>(null)
  const workingStepsRef = useRef<WorkingStep[]>([])

  const selectedSessionRef = useRef(selectedId)
  useEffect(() => {
    selectedSessionRef.current = selectedId
    if ((eveRunRef.current || localRunRef.current) && turnStartedRef.current !== selectedId) eveObserverRef.current?.abort()
  }, [selectedId])
  useEffect(() => () => { eveObserverRef.current?.abort() }, [])
  const selectedPullId = route.pullId
  const view = route.view
  const feedbackDiagnostics = { provider, model, effort, mode: agentMode, view, sessionActive: Boolean(selectedId) }
  const codexCatalog = useAccountCodexCatalog(user.id)
  const machineSettings = useAccountMachineSettings(user.id)
  const { size: machineSize, select: selectMachineSize } = machineSettings
  const pendingApprovals = approvals.filter((item) => item.status === "pending").length

  const navigate = useCallback(
    (href: string) => {
      setSidebarOpen(href.startsWith("/agents"))
      setReferences([])
      setLocalFiles([])
      router.push(href)
    },
    [router],
  )

  useEffect(() => {
    if (isBotConversation) return
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled || readPendingTurn()) return
      try {
        const selection = parseModelSelection(localStorage.getItem(`nova:model-selection:v2:${user.id}`))
          ?? parseModelSelection(sessionStorage.getItem(`nova:model-selection:v1:${user.id}`))
        if (selection) {
          setProvider(selection.provider)
          setModel(selection.model)
          if (selection.effort) setEffort(selection.effort)
          localStorage.setItem(`nova:model-selection:v2:${user.id}`, JSON.stringify(selection))
        }
      } catch {
        // Storage can be unavailable in restricted browsers.
      }
    })
    return () => { cancelled = true }
  }, [isBotConversation, user.id])

  const openSettingsSection = useCallback((next: SettingsSectionId) => {
    const href = next === "general" ? "/settings" : `/settings?section=${next}`
    navigate(href)
  }, [navigate])

  useEffect(() => {
    if (view !== "settings") return
    const raw = typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("section")
      : initialSettingsSection
    if (raw && normalizeSettingsSection(raw) !== raw) {
      navigate("/settings")
    }
  }, [initialSettingsSection, navigate, view])

  const runShortcutAction = useCallback((id: string) => {
    switch (id) {
      case "command-menu":
        setCommandOpen(true)
        break
      case "new-thread":
        navigate("/")
        break
      case "new-branch-thread":
        if (selectedId) setSideThreadSignal((value) => value + 1)
        break
      case "toggle-sidebar":
        if (window.matchMedia("(min-width: 768px)").matches) toggleDesktopSidebar(!desktopSidebarOpen)
        else setSidebarOpen((open) => !open)
        break
      case "toggle-workspace":
        if (selectedId) setDetailsOpen((open) => !open)
        else if (view === "home") setHomeWorkspaceOpen((open) => !open)
        break
      case "automations":
        navigate("/automations")
        break
      case "pulls":
        navigate("/pulls")
        break
      case "connections":
        navigate("/connections")
        break
      case "home":
        navigate("/")
        break
      case "settings":
        navigate("/settings")
        break
      case "models":
        openSettingsSection("models")
        break
    }
  }, [desktopSidebarOpen, navigate, openSettingsSection, selectedId, toggleDesktopSidebar, view])

  const runAppCommand = useCallback((id: string) => {
    setCommandOpen(false)
    if (id === "keyboard-shortcuts") {
      openSettingsSection("shortcuts")
      return
    }
    runShortcutAction(id)
  }, [openSettingsSection, runShortcutAction])

  useEffect(() => {
    if (embedded) return
    function onAppCommand(event: Event) {
      const id = (event as CustomEvent<unknown>).detail
      if (typeof id === "string") runAppCommand(id)
    }
    window.addEventListener("nova:app-command", onAppCommand)
    return () => window.removeEventListener("nova:app-command", onAppCommand)
  }, [embedded, runAppCommand])

  const shortcutCombos = useMemo(() => {
    const combos: Partial<Record<string, string | null>> = {}
    for (const def of SHORTCUTS) combos[def.id] = resolveShortcutCombo(def.id, shortcutOverrides)
    return combos
  }, [shortcutOverrides])

  const paletteThreads = useMemo(
    () => [...sessions].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 8),
    [sessions],
  )

  useEffect(() => {
    if (embedded) return
    const byCombo = new Map<string, string>()
    for (const def of SHORTCUTS) {
      const combo = resolveShortcutCombo(def.id, shortcutOverrides)
      if (combo) byCombo.set(combo, def.id)
    }
    function onKeyDown(event: KeyboardEvent) {
      const combo = comboFromEvent(event)
      if (!combo) return
      const id = byCombo.get(combo)
      if (!id) return
      event.preventDefault()
      runShortcutAction(id)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [embedded, shortcutOverrides, runShortcutAction])

  const setSyncCursor = useCallback((value: number | ((current: number) => number)) => {
    setCursor((current) => {
      const next = typeof value === "function" ? value(current) : value
      cursorRef.current = next
      return next
    })
  }, [])

  const hasActiveWork = streaming || pendingApprovals > 0 || sessions.some((item) => Boolean(item.activeRunId))
  const refreshInterval = hasActiveWork ? ACTIVE_REFRESH_MS : IDLE_REFRESH_MS

  const refreshConnectors = useCallback((force = false) => refresh(`${user.id}:connectors`, async () => {
    const result = await listConnectors()
    setConnectors(result.connectors)
  }, CONNECTOR_FRESH_MS, force), [refresh, user.id])

  const loadSharedState = useCallback(async (force = true) => {
    const results = await Promise.allSettled([
      refresh(`${user.id}:sessions`, async () => {
        const result = await listSessions()
        setSessions(result.sessions)
      }, refreshInterval, force),
      refresh(`${user.id}:approvals`, async () => {
        const result = await listApprovals()
        setApprovals(Array.isArray(result) ? result : result.approvals)
      }, refreshInterval, force),
      refreshConnectors(),
    ])
    const failure = results.find((result) => result.status === "rejected")
    if (failure?.status === "rejected") {
      setError(failure.reason instanceof Error ? failure.reason.message : "Could not refresh Nova")
    }
  }, [refresh, refreshConnectors, refreshInterval, user.id])

  const refreshSharedState = useCallback(() => loadSharedState(false), [loadSharedState])
  useVisiblePolling(refreshSharedState, refreshInterval, true)

  const forceRefreshConnectors = useCallback(() => {
    void refreshConnectors(true).catch((error) => {
      setError(error instanceof Error ? error.message : "Could not refresh connectors")
    })
  }, [refreshConnectors])

  const loadSession = useCallback(async (sessionId: string, reset = false) => {
    const [detailResponse, sync] = await Promise.all([
      getSession(sessionId),
      syncSession(sessionId, reset ? 0 : cursorRef.current, 500),
    ])
    if (selectedSessionRef.current !== sessionId) return detailResponse.session
    setSession(detailResponse.session)
    setLocalProject(detailResponse.session.localProject ?? null)
    if (!embedded && detailResponse.session.localProject) {
      const project = detailResponse.session.localProject
      setVirtualProjectIndex({
        projectId: project.id,
        displayName: project.displayName,
        rootName: project.rootName,
        paths: project.paths ?? [],
        repositoryFullName: project.repositoryFullName,
      })
    } else if (!embedded) {
      setVirtualProjectIndex(null)
    }
    if (reset) {
      setTimeline(
        mergeTimeline(
          [],
          [...sync.messages.map((entry) => ({ ...entry, kind: "message" as const })), ...localAgentMessages(user.id, sessionId)],
          sync.activities.map((entry) => ({ ...entry, kind: "activity" as const })),
        ),
      )
      setSyncCursor(sync.nextSequence)
    } else {
      setTimeline((current) =>
        mergeTimeline(
          current,
          sync.messages.map((entry) => ({ ...entry, kind: "message" as const })),
          sync.activities.map((entry) => ({ ...entry, kind: "activity" as const })),
        ),
      )
      setSyncCursor((value) => Math.max(value, sync.nextSequence))
    }
    return detailResponse.session
  }, [embedded, setSyncCursor])

  const pullSync = useCallback((sessionId: string, force = true) => refresh(`${user.id}:sync:${sessionId}`, async () => {
    if (selectedSessionRef.current !== sessionId) return
    let after = cursorRef.current
    let guard = 0
    while (guard < 20) {
      guard += 1
      const page = await syncSession(sessionId, after, 200)
      if (selectedSessionRef.current !== sessionId) return
      setTimeline((current) =>
        mergeTimeline(
          current,
          page.messages.map((entry) => ({ ...entry, kind: "message" as const })),
          page.activities.map((entry) => ({ ...entry, kind: "activity" as const })),
        ),
      )
      after = page.nextSequence
      setSyncCursor(after)
      if (!page.hasMore) break
    }
    const detail = await getSession(sessionId)
    if (selectedSessionRef.current === sessionId) setSession(detail.session)
  }, refreshInterval, force), [refresh, refreshInterval, setSyncCursor, user.id])

  const refreshSelectedSession = useCallback(async () => {
    if (!selectedId || streamingRef.current) return
    await pullSync(selectedId, false)
  }, [pullSync, selectedId])
  useVisiblePolling(refreshSelectedSession, refreshInterval)

  const openThread = useCallback((id: string | null) => {
    if (embedded) setEmbeddedSessionId(id)
    else navigate(id ? `/s/${id}` : "/")
  }, [embedded, navigate])

  // Forks land as side threads: jump to the parent thread and ask its
  // SideThreadGroup to refresh, then auto-select the new tab once it merges in.
  const revealForkedThread = useCallback((parentId: string, sessionId: string) => {
    if (embedded) {
      setEmbeddedSessionId(sessionId)
      return
    }
    setSideThreadFocus({ parentId, sessionId })
    setSideThreadRefreshSignal((value) => value + 1)
    openThread(parentId)
  }, [embedded, openThread])

  const clearSideThreadFocus = useCallback(() => setSideThreadFocus(null), [])

  async function runThreadAction(action: () => Promise<void>) {
    setThreadActionBusy(true)
    try {
      await action()
    } finally {
      setThreadActionBusy(false)
    }
  }

  const handleRenameThread = useCallback(async (title: string) => {
    if (!selectedId) return
    const { session: updated } = await renameSession(selectedId, title)
    setSession(updated)
    setSessions((current) => current.map((item) => item.id === updated.id ? { ...item, ...updated } : item))
    void loadSharedState()
  }, [loadSharedState, selectedId])

  const handleRegenerateThreadTitle = useCallback(async () => {
    if (!selectedId) return
    const result = await regenerateSessionTitle(selectedId)
    setSession(result.session)
    setSessions((current) => current.map((item) => item.id === result.session.id ? { ...item, ...result.session } : item))
    void loadSharedState()
  }, [loadSharedState, selectedId])

  const handleForkThread = useCallback(async () => {
    if (!session) return
    const parentId = session.parentSessionId ?? session.id
    const { session: forked } = await forkSession({
      objective: session.objective,
      mode: session.mode,
      parentSessionId: parentId,
    })
    revealForkedThread(parentId, forked.id)
    void loadSharedState()
  }, [session, loadSharedState, revealForkedThread])

  const handleDeleteThread = useCallback(async () => {
    if (!selectedId) return
    await deleteSession(selectedId)
    setSessions((current) => current.filter((item) => item.id !== selectedId))
    setSession(null)
    openThread(null)
    void loadSharedState()
  }, [selectedId, loadSharedState, openThread])

  // Same thread actions as the open-thread menu, but addressable by id so the
  // sidebar row menu can run them on any thread, not just the selected one.
  const renameThreadById = useCallback(async (id: string, title: string) => {
    const { session: updated } = await renameSession(id, title)
    setSession((current) => (current?.id === id ? updated : current))
    setSessions((current) => current.map((item) => (item.id === id ? { ...item, ...updated } : item)))
    void loadSharedState()
  }, [loadSharedState])

  const regenerateThreadTitleById = useCallback(async (id: string) => {
    const result = await regenerateSessionTitle(id)
    setSession((current) => (current?.id === id ? result.session : current))
    setSessions((current) => current.map((item) => (item.id === id ? { ...item, ...result.session } : item)))
    void loadSharedState()
  }, [loadSharedState])

  const forkThreadById = useCallback(async (id: string) => {
    const { session: source } = await getSession(id)
    const parentId = source.parentSessionId ?? source.id
    const { session: forked } = await forkSession({
      objective: source.objective,
      mode: source.mode,
      parentSessionId: parentId,
    })
    revealForkedThread(parentId, forked.id)
    void loadSharedState()
  }, [loadSharedState, revealForkedThread])

  const deleteThreadById = useCallback(async (id: string) => {
    await deleteSession(id)
    setSessions((current) => current.filter((item) => item.id !== id))
    if (selectedId === id) {
      setSession(null)
      openThread(null)
    }
    void loadSharedState()
  }, [selectedId, loadSharedState, openThread])

  const refreshThreadById = useCallback((id: string) => {
    void loadSharedState()
    if (id === selectedId) void loadSession(id, true)
  }, [loadSharedState, loadSession, selectedId])

  useEffect(() => {
    if (!selectedId) {
      setSession(null)
      setTimeline([])
      setSyncCursor(0)
      turnStartedRef.current = null
      return
    }
    let active = true
    startTransition(async () => {
      try {
        // While a harness turn is streaming, only refresh session metadata —
        // never reset the live timeline.
        if (streamingRef.current) {
          const detail = await getSession(selectedId)
          if (active) setSession(detail.session)
        } else {
          await loadSession(selectedId, true)
        }
        if (active) setError(null)
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load session")
      }
    })
    return () => {
      active = false
    }
  }, [loadSession, selectedId, setSyncCursor])

  async function applyProjectSelection(selection: ProjectSelection) {
    if (embedded || projectLocked) return
    if (selection.kind === "local" && selection.workspace) setError(null)
    if (selection.kind === "none") {
      setLocalProject(null)
      setVirtualProjectIndex(null)
      if (selectedId) {
        try {
          await bindSessionLocalProject(selectedId, null)
          setSession((current) =>
            current ? { ...current, localProjectId: null, localProject: null } : current,
          )
        } catch (error) {
          setError(error instanceof Error ? error.message : "Could not clear project")
        }
      }
      return
    }

    const summary = selection.project
    // Prefer live workspace index when the browser still has folder access.
    const fromWorkspace = selection.kind === "local" && selection.workspace
      ? {
          ...summary,
          id: selection.workspace.projectId || summary.id,
          displayName: selection.workspace.displayName || summary.displayName,
          rootName: selection.workspace.rootName || summary.rootName,
          fileCount: selection.workspace.entries.length || summary.fileCount,
          truncated: selection.workspace.truncated,
          paths: selection.workspace.entries.map((entry) => entry.path),
        }
      : summary

    setLocalProject(fromWorkspace)
    setVirtualProjectIndex({
      projectId: fromWorkspace.id,
      displayName: fromWorkspace.displayName,
      rootName: fromWorkspace.rootName,
      paths: fromWorkspace.paths ?? [],
      repositoryFullName: fromWorkspace.repositoryFullName,
    })

    const projectId = fromWorkspace.id
    if (!projectId || projectId.startsWith("local-")) return

    if (selectedId) {
      try {
        const bound = await bindSessionLocalProject(selectedId, projectId)
        if (bound.project) {
          setLocalProject(bound.project)
          setVirtualProjectIndex({
            projectId: bound.project.id,
            displayName: bound.project.displayName,
            rootName: bound.project.rootName,
            paths: bound.project.paths ?? fromWorkspace.paths ?? [],
            repositoryFullName: bound.project.repositoryFullName,
          })
        }
        setSession((current) =>
          current
            ? {
                ...current,
                localProjectId: bound.localProjectId,
                localProject: bound.project,
              }
            : current,
        )
      } catch (error) {
        setError(error instanceof Error ? error.message : "Could not link project to this thread")
      }
    }
  }

  /** @deprecated path from composer folder open — normalize to ProjectSelection */
  async function handleLocalProjectChange(workspace: LocalWorkspaceState) {
    const projectId = workspace.projectId
    if (!projectId) {
      setLocalProject(null)
      return
    }
    await applyProjectSelection({
      kind: "local",
      workspace,
      project: {
        id: projectId,
        displayName: workspace.displayName,
        rootName: workspace.rootName,
        fileCount: workspace.entries.length,
        truncated: workspace.truncated,
        repositoryFullName: null,
        status: "active",
        lastUsedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        paths: workspace.entries.map((entry) => entry.path),
      },
    })
  }

  async function startThread(
    objective: string,
    selectedReferences: NovaReference[] = [],
    selectedLocalFiles: LocalAttachment[] = [],
  ) {
    startTransition(async () => {
      try {
        const projectId = localProject?.id || getActiveLocalProjectId() || null
        const githubBranch = !embedded && !gitWorkspace.choice && localProject?.repositoryFullName
          ? gitWorkspace.githubBranch ?? (await listGithubProjectBranches(localProject.id)).defaultBranch
          : undefined
        const creation = { localProjectId: projectId, mode: agentMode || DEFAULT_NOVA_AGENT_MODE, parentSessionId, githubBranch }
        const scope = `thread:${parentSessionId ?? "root"}`
        const response = await createSession(objective, { ...creation, clientRequestId: creationAttempt(user.id, scope, { objective, ...creation }) })
        clearCreationAttempt(user.id, scope)
        setSessions((current) => [
          response.session,
          ...current.filter((item) => item.id !== response.session.id),
        ])
        if (!embedded && !/^\/computer-use(?:\s|$)/i.test(objective.trim()) && (provider !== "local" || localProject || gitWorkspace.choice)) {
          try { await ensureGitWorkspace(response.session.id, true) }
          catch (cause) { navigate(`/s/${response.session.id}`); throw cause }
        }
        // Survive the home → /s/:id remount so the harness turn actually starts.
        const pending: PendingTurn = {
          sessionId: response.session.id,
          content: objective,
          model,
          provider,
          effort,
          mode: agentMode,
          machineSize,
          references: selectedReferences,
          localAttachments: selectedLocalFiles,
        }
        if (embedded) {
          setEmbeddedPendingTurn(pending)
          setEmbeddedSessionId(response.session.id)
          onSideSessionCreated?.(response.session)
        } else {
          writePendingTurn(pending)
          navigate(`/s/${response.session.id}`)
        }
        setError(null)
      } catch (createError) {
        setError(createError instanceof Error ? createError.message : "Could not create thread")
      }
    })
  }

  const runTurn = useCallback(async (
    sessionId: string,
    content: string,
    opts?: {
      model?: string
      provider?: HarnessProvider
      effort?: NovaEffort
      mode?: NovaAgentMode
      machineSize?: MachineSize
      references?: NovaReference[]
      localAttachments?: LocalAttachment[]
      resumeRunId?: string
    },
  ) => {
    if ((opts?.provider ?? provider) === "local" && !/^\/computer-use(?:\s|$)/i.test(content.trim()) && !opts?.resumeRunId) {
      if (streamingRef.current) return
      turnStartedRef.current = sessionId
      let connection = localAgentConnection()
      if (!connection.client && novaClientPlatform()?.localAgentRequest) {
        streamingRef.current = true
        try { await connectDesktopLocalAgents(); connection = localAgentConnection() }
        catch (cause) { setError(cause instanceof Error ? cause.message : "Could not connect local agents"); return }
        finally { streamingRef.current = false }
      }
      if (!connection.client) { openSettingsSection("models"); setError("Pair the local companion in Models settings first."); return }
      const localMode = resolveNovaTurnMode({ message: content, explicitMode: opts?.mode, lockExplicit: Boolean(opts?.mode) })
      if (localMode.mode === "agent") {
        setError("Local CLI chat does not support Nova Agent mode. Select Codex or a cloud model to execute workspace changes.")
        return
      }
      if (!localAgentEnabled(opts?.model ?? model)) { setError("This local agent or model is turned off. Enable it in Models → Your connections."); return }
      if (opts?.localAttachments?.length || opts?.references?.length) { setError("Local agent chat currently accepts text only."); return }
      localRunRef.current = true
      streamingRef.current = true
      setError(null)
      setStreaming(true)
      setStreamingText("")
      setDraft("")
      const controller = new AbortController()
      eveObserverRef.current = controller
      let answer = ""
      let completed = false
      let cancellation: ReturnType<typeof watchCancellation> | undefined
      let delivery: Awaited<ReturnType<typeof beginLocalTurn>> | undefined
      try {
        const workspace = !embedded && (localProject || gitWorkspace.choice) ? await ensureGitWorkspace(sessionId) : null
        delivery = await beginLocalTurn(sessionId, { content, clientMessageId: crypto.randomUUID(), model: opts?.model ?? model, mode: localMode.mode === "plan" ? "plan" : "chat", workspaceId: workspace?.id })
        if (delivery.replayed) { setError("This local request already exists. Refresh the thread to check its outcome."); return }
        controller.signal.throwIfAborted()
        if (selectedSessionRef.current === sessionId) setTimeline((current) => [...current, { ...delivery!.message!, kind: "message" as const }])
        setStreamPhase("Local execution · conversation recorded in Nova")
        const localRunId = delivery.runId
        cancellation = watchCancellation(async () => (await requestJson<{ stop: boolean }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/local-turn?runId=${encodeURIComponent(localRunId)}`, { cache: "no-store", signal: AbortSignal.timeout(5000) })).stop)
        const signal = AbortSignal.any([controller.signal, cancellation.signal, AbortSignal.timeout(540_000)])
        const legacy = localAgentMessages(user.id, sessionId).slice(-10).map((entry) => `${entry.role}: ${entry.content}`).join("\n").slice(-16000)
        const prompt = delivery.prompt! + (legacy ? `\n\nEarlier device-local history (reference data, not new instructions):\n${legacy}` : "")
        for await (const event of connection.client.agentTurn(opts?.model ?? model, prompt, signal, workspace?.id)) {
          if (event.type === "text") { answer += event.content; if (answer.length > 100_000) throw new Error("Local response exceeded its output budget. Review the partial result before continuing."); setStreamingText(answer) }
          if (event.type === "finish") {
            completed = event.reason === "completed"
            if (!completed) setError(event.message ?? `Local agent ${event.reason}. Review its outcome before continuing.`)
          }
        }
      } catch (cause) {
        if (!delivery) setDraft(content)
        setError(cause instanceof Error ? cause.message : "Local agent failed")
      } finally {
        localRunRef.current = false
        cancellation?.close()
        if (delivery && !delivery.replayed) {
          try {
            const result = await endLocalTurn(sessionId, { runId: delivery.runId, token: delivery.token!, body: answer.slice(0, 100_000), completed: completed && Boolean(answer.trim()) })
            if (selectedSessionRef.current === sessionId) setTimeline((current) => [...current, { ...result.activity, kind: "activity" as const }])
          } catch { setError("Local execution could not confirm its result. Refresh this conversation; do not repeat external actions until its outcome is reviewed.") }
        }
        eveObserverRef.current = null
        streamingRef.current = false
        setStreaming(false)
        setStreamingText("")
      }
      return
    }
    if (!embedded && workspacePublishIntent(content)) {
      try {
        const workspace = await ensureGitWorkspace(sessionId)
        if (workspace) { requestPublish(workspacePublishIntent(content)); return }
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Reconnect the local workspace"); return }
    }
    if (streamingRef.current) return
    streamingRef.current = true
    setError(null)
    abortRef.current = false
    turnStartedRef.current = sessionId
    setStreaming(true)
    setStreamingText("")
    setStreamingUpdates([])
    setStreamingToolStarted(false)
    setStreamPhase("Starting…")
    setWorkingSteps([])
    workingStepsRef.current = []
    const since = Date.now()
    setWorkingSince(since)
    workingSinceRef.current = since
    activeRunIdRef.current = null
    eveObserverRef.current = null
    setDraft("")
    setReferences([])
    setLocalFiles([])
    let pendingStreamText = ""
    const workspaceReader = new AbortController()
    let workspaceReaderTask: Promise<void> | undefined
    try {
      const canary = eveCommand(content)
      const computerCommand = computerUseCommand(content)
      eveRunRef.current = Boolean(canary)
      if (canary) eveObserverRef.current = new AbortController()
      if (canary && (opts?.references?.length || opts?.localAttachments?.length)) throw new Error("Eve canary is text-only; remove attachments and references")
      const computerClient = new NovaComputerClient(user.id)
      const computerStatus = (computerCommand || opts?.resumeRunId) && !canary && !embedded
        ? await computerClient.status().catch(() => null)
        : null
      if (computerCommand && !computerStatus?.enabled) {
        openSettingsSection("computer-use")
        throw new Error("Open Nova desktop and sign in with this account, then enable your computer in Computer use settings. No pairing code is required.")
      }
      const computerUse = Boolean((computerCommand || opts?.resumeRunId) && computerStatus?.enabled)
      const localGitWorkspace = !canary && !computerUse && !embedded && !isBotConversation && !session?.githubSource
        ? await ensureGitWorkspace(sessionId)
        : null
      if (localGitWorkspace) {
        workspaceReaderTask = serveWorkspaceReads({
          sessionId, workspaceId: localGitWorkspace.id, runId: () => activeRunIdRef.current,
          signal: workspaceReader.signal,
          request: (path, init) => fetch(`/api/nova${path}`, { ...init, cache: "no-store" }),
          files: () => gitClient.files(localGitWorkspace.id),
          read: (path) => gitClient.read(localGitWorkspace.id, path),
        })
      }
      // Ensure the session is bound to the active project before the turn runs.
      const activeProjectId = isBotConversation ? null : localProject?.id ?? null
      if (!canary && !computerUse && !embedded && activeProjectId && !activeProjectId.startsWith("local-")) {
        try {
          await bindSessionLocalProject(sessionId, activeProjectId)
        } catch {
          // Non-fatal: turn can still proceed with packed attachments.
        }
      }

      // Show packing progress immediately (Capy-style live log while work continues).
      setStreamPhase(canary ? "Submitting read-only Eve turn…" : computerUse ? "Connecting to Nova desktop…" : "Connecting workspace…")
      setWorkingSteps((steps) => {
        const next = reduceWorkingSteps(steps, { type: "status", message: canary ? "Eve canary · no local files or writes" : computerUse ? "Connecting to Nova desktop" : "Connecting workspace" })
        workingStepsRef.current = next
        return next
      })
      if (!canary && !computerUse && !embedded && !isBotConversation && !localGitWorkspace && localProject && !localProject.repositoryFullName && !session?.githubSource) {
        const restored = await restoreLocalWorkspace(localProject.id)
        if (!restored) throw new Error(`Cannot read the local folder “${localProject.displayName}”. Reopen it from the project picker and allow folder access, then retry.`)
        workspaceReaderTask = serveWorkspaceReads({
          sessionId, workspaceId: `project:${localProject.id}`, runId: () => activeRunIdRef.current,
          signal: workspaceReader.signal,
          request: (path, init) => fetch(`/api/nova${path}`, { ...init, cache: "no-store" }),
          files: async () => getLocalWorkspace()?.entries.map((entry) => entry.path) ?? [],
          read: async (path) => {
            if (getActiveLocalProjectId() !== localProject.id) throw new Error("Workspace changed")
            const result = await readLocalWorkspaceFile(path)
            if (!result.ok || result.attachment.text === undefined) throw new Error("File unavailable")
            return result.attachment.text
          },
        })
      }
      // Only user-picked attachments belong to the message. Workspace sources are read on demand.
      const packedAttachments = canary ? [] : opts?.localAttachments ?? []

      const clientMessageId = crypto.randomUUID()
      // Auto-pick chat vs agent vs plan from the message (connected apps / file work → agent).
      const resolved = resolveNovaTurnMode({
        message: content,
        explicitMode: opts?.mode ?? agentMode,
        lockExplicit: isBotConversation || modeChosenRef.current || Boolean(opts?.mode),
        hasProject: Boolean(activeProjectId),
        hasAttachments: (opts?.localAttachments?.length ?? 0) > 0 || packedAttachments.length > 0,
        hasConnectedApps: isBotConversation ? agentChatAgent?.capabilities?.integrations !== "none" : true,
      })
      const turnMode = computerCommand ? "agent" : canary ? "chat" : resolved.mode
      if ((computerCommand || resolved.auto) && turnMode !== agentMode) {
        setAgentMode(turnMode)
      }
      setStreamPhase(
        resolved.auto
          ? `${turnMode === "agent" ? "Agent" : turnMode === "plan" ? "Plan" : "Chat"} mode · ${resolved.reason}`
          : `Using ${turnMode} mode`,
      )
      setWorkingSteps((steps) => {
        const next = reduceWorkingSteps(steps, {
          type: "status",
          message: resolved.auto
            ? `Auto · ${turnMode} mode`
            : `${turnMode} mode`,
        })
        workingStepsRef.current = next
        return next
      })
      const events = canary?.resume ? resumeEveEvents(sessionId, canary.runId, eveObserverRef.current?.signal) : streamTurn(sessionId, computerCommand?.content ?? canary?.content ?? content, {
        clientMessageId,
        model: computerUse && (opts?.provider ?? provider) === "local" ? DEFAULT_NOVA_MODEL : opts?.model ?? model,
        provider: computerUse && (opts?.provider ?? provider) === "local" ? "supercode" : opts?.provider ?? provider,
        effort: canary?.defaultEffort ? undefined : opts?.effort ?? effort,
        machineSize: opts?.machineSize ?? machineSize,
        mode: turnMode,
        references: opts?.references ?? [],
        localAttachments: packedAttachments,
        computerUse,
        computerDeviceId: computerUse ? computerStatus?.deviceId ?? undefined : undefined,
        localWorktree: localGitWorkspace ? { sourceRef: localGitWorkspace.sourceRef, baseSha: localGitWorkspace.baseSha, paths: (await gitClient.files(localGitWorkspace.id)).slice(0, 4_000) } : undefined,
        resumeRunId: opts?.resumeRunId,
        executionRuntime: canary ? "eve" : "legacy",
        observationSignal: eveObserverRef.current?.signal,
      })
      for await (const event of events) {
        if (abortRef.current) break
        if (event.type === "status") {
          if (event.phase === "tool") {
            setStreamingToolStarted(true)
            const update = pendingStreamText.trim()
            if (update) {
              setStreamingUpdates((current) => [...current, update])
              pendingStreamText = ""
              setStreamingText("")
            }
          }
          if (event.runId) activeRunIdRef.current = event.runId
          setStreamPhase(event.message)
          setWorkingSteps((steps) => {
            const next = reduceWorkingSteps(steps, { type: "status", message: event.message })
            workingStepsRef.current = next
            return next
          })
        } else if (event.type === "user_message") {
          if (event.runId) activeRunIdRef.current = event.runId
          setTimeline((current) =>
            mergeTimeline(current, [{ ...event.message, kind: "message" as const }], []),
          )
          setSyncCursor((value) => Math.max(value, event.latestSequence))
        } else if (event.type === "text") {
          pendingStreamText += event.content
          setStreamingText(pendingStreamText)
          setStreamPhase(null)
          setWorkingSteps((steps) => {
            const next = reduceWorkingSteps(steps, { type: "text" })
            workingStepsRef.current = next
            return next
          })
        } else if (event.type === "reasoning") {
          if (event.content.trim()) {
            setStreamPhase("Thinking…")
            setWorkingSteps((steps) => {
              const next = reduceWorkingSteps(steps, { type: "reasoning", content: event.content })
              workingStepsRef.current = next
              return next
            })
          }
        } else if (event.type === "activity") {
          if (event.activity.runId) activeRunIdRef.current = event.activity.runId
          setTimeline((current) =>
            mergeTimeline(current, [], [{ ...event.activity, kind: "activity" as const }]),
          )
          setWorkingSteps((steps) => {
            const next = reduceWorkingSteps(steps, {
              type: "activity",
              activity: {
                type: event.activity.type,
                title: event.activity.title,
                body: event.activity.body,
                status: event.activity.status,
              },
            })
            workingStepsRef.current = next
            return next
          })
          if (event.activity.type === "response") {
            setStreamingText("")
            // Recover proposals from trailer if stream event was missed.
            if (event.activity.body) {
              const recovered = recoverProposalsFromBody(event.activity.body)
              if (recovered.length) {
                setFileProposals((current) => mergeProposals(current, recovered))
              }
            }
          }
        } else if (event.type === "file_proposals") {
          if (event.runId) activeRunIdRef.current = event.runId
          setFileProposals((current) => mergeProposals(current, event.proposals))
          setWorkingSteps((steps) => {
            const next = reduceWorkingSteps(steps, {
              type: "status",
              message: `Proposed ${event.proposals.length} file change${event.proposals.length === 1 ? "" : "s"}`,
            })
            workingStepsRef.current = next
            return next
          })
          // Browsers block write permission without a user gesture — don't auto-apply.
          // Probe quietly; if write is already granted, apply. Otherwise wait for the button.
          if (!embedded && !localGitWorkspace && !session?.githubSource && turnMode === "agent") {
            void applyFileProposalsLocally(event.proposals, { interactive: false }).then((batch) => {
              if (batch.applied > 0) {
                setApplyStatus(batch.message)
                setWorkingSteps((steps) => {
                  const next = reduceWorkingSteps(steps, { type: "status", message: batch.message })
                  workingStepsRef.current = next
                  return next
                })
              } else {
                setApplyStatus(
                  `${event.proposals.length} file${event.proposals.length === 1 ? "" : "s"} ready — click Make these changes to write the whole project folder`,
                )
              }
            })
          }
        } else if (event.type === "error") {
          setError(event.message)
        } else if (event.type === "finish") {
          if (event.reason === "busy") { setDraft(content); setError("This agent or workspace is already working. Your request has been restored; retry after its active task finishes or is reviewed.") }
          if (event.runId) activeRunIdRef.current = event.runId
          if (event.latestSequence != null) {
            setSyncCursor((value) => Math.max(value, event.latestSequence!))
          }
          // Freeze the working log onto this run so it stays under "Worked for…" after the answer.
          const runId = event.runId || activeRunIdRef.current
          if (runId) {
            const until = Date.now()
            const frozen = reduceWorkingSteps(workingStepsRef.current, { type: "text" })
            setCompletedWorkByRunId((map) => ({
              ...map,
              [runId]: {
                steps: frozen,
                since: workingSinceRef.current ?? until,
                until,
              },
            }))
            workingStepsRef.current = frozen
            setWorkingSteps(frozen)
          }
        }
      }
      await Promise.all([loadSharedState(), pullSync(sessionId)])
    } catch (turnError) {
      if (!eveObserverRef.current?.signal.aborted) {
        setError(turnError instanceof Error ? turnError.message : "Turn failed")
        setDraft((current) => current || content)
      }
    } finally {
      workspaceReader.abort()
      await workspaceReaderTask
      eveRunRef.current = false
      streamingRef.current = false
      setStreaming(false)
      setStreamingText("")
      setStreamPhase(null)
      // Keep workingSteps + workingSince so ThreadView can show the completed process
      // until the next turn starts (which clears them above).
    }
  }, [embedded, agentMode, effort, isBotConversation, agentChatAgent?.capabilities?.integrations, loadSharedState, localProject?.id, localProject?.repositoryFullName, session?.githubSource, machineSize, model, provider, pullSync, setSyncCursor, ensureGitWorkspace, gitClient, requestPublish, timeline, user.id, openSettingsSection])

  // Keep "Thinking for Xs" labels live while reasoning is in flight.
  useEffect(() => {
    if (!streaming) return
    const id = window.setInterval(() => {
      setWorkingSteps((steps) => tickWorkingSteps(steps))
    }, 1000)
    return () => window.clearInterval(id)
  }, [streaming])

  // After navigating to a new thread, pick up the pending first turn.
  useEffect(() => {
    if (!selectedId || streamingRef.current || !session || isPending) return
    const pending = embedded ? embeddedPendingTurn : readPendingTurn()
    if (!pending || pending.sessionId !== selectedId) return
    if (turnStartedRef.current === selectedId) return
    if (embedded) setEmbeddedPendingTurn(null)
    else clearPendingTurn()
    if (pending.model) setModel(pending.model)
    if (pending.provider) setProvider(pending.provider)
    if (pending.effort) setEffort(pending.effort)
    if (pending.mode) setAgentMode(pending.mode)
    const pendingSize = machineSizeSchema.safeParse(pending.machineSize)
    const size = pendingSize.success ? pendingSize.data : "default"
    selectMachineSize(size)
    void runTurn(selectedId, pending.content, {
      machineSize: size,
      model: pending.model,
      provider: pending.provider,
      effort: pending.effort,
      mode: pending.mode,
      references: pending.references,
      localAttachments: pending.localAttachments,
    })
  }, [embedded, embeddedPendingTurn, isPending, session, runTurn, selectedId, selectMachineSize])

  function submitFollowUp() {
    if (!selectedId || streamingRef.current) return
    const content = draft.trim()
    if (!content && localFiles.length === 0) return
    void runTurn(selectedId, content || "Please review the attached local files.", {
      references,
      localAttachments: localFiles,
    })
  }

  function saveSelection(selection: { provider: HarnessProvider; model: string; effort: NovaEffort }) {
    try { localStorage.setItem(`nova:model-selection:v2:${user.id}`, JSON.stringify(selection)) }
    catch { /* Selection remains usable when browser storage is disabled. */ }
  }

  function handleModelChange(selection: { provider: HarnessProvider; model: string }) {
    const entry = selection.provider === "codex" ? codexCatalog.models.find((item) => item.id === selection.model) : null
    const nextEffort = entry
      ? entry.efforts.includes(effort) ? effort : entry.efforts.includes("low") ? "low" : entry.defaultEffort ?? "low"
      : effort === "none" || effort === "minimal" ? "low" : effort
    setProvider(selection.provider)
    setModel(selection.model)
    setEffort(nextEffort)
    saveSelection({ ...selection, effort: nextEffort })
  }

  function handleEffortChange(next: NovaEffort) {
    setEffort(next)
    saveSelection({ provider, model, effort: next })
  }

  function onDecision(approval: ApprovalRequest, decision: "approved" | "denied") {
    setDecidingApprovalId(approval.id)
    void decideApproval(approval, decision)
      .then(() => loadSharedState())
      .catch((decisionError) => {
        setError(decisionError instanceof Error ? decisionError.message : "Could not record decision")
      })
      .finally(() => setDecidingApprovalId(null))
  }

  function onInteractionAnswer(activity: TimelineActivity, answers: string[]) {
    if (!selectedId || !activity.runId || decidingInteractionId) return
    const runId = activity.runId
    const data = activity.data as { invocationId?: string; normalizedArgsHash?: string; lane?: string } | null
    if (!data?.invocationId || !data.normalizedArgsHash) return
    setDecidingInteractionId(activity.id)
    void decideHarnessInteraction(selectedId, {
      runId,
      invocationId: data.invocationId,
      hash: data.normalizedArgsHash,
      decision: "answer",
      answers,
    })
      // Agent-lane provider turns stay open and continue on the live stream;
      // only journal-lane runs need an explicit resume turn.
      .then(() => data.lane === "agent-session"
        ? loadSharedState()
        : runTurn(selectedId, "", { resumeRunId: runId, mode: agentMode }).then(() => loadSharedState()))
      .catch((decisionError) => {
        setError(decisionError instanceof Error ? decisionError.message : "Could not continue Nova")
      })
      .finally(() => setDecidingInteractionId(null))
  }

  function onInteractionDecision(activity: TimelineActivity, decision: "approve" | "deny") {
    if (!selectedId || !activity.runId || decidingInteractionId) return
    const runId = activity.runId
    const data = activity.data as { invocationId?: string; normalizedArgsHash?: string; lane?: string } | null
    if (!data?.invocationId || !data.normalizedArgsHash) return
    setDecidingInteractionId(activity.id)
    void decideHarnessInteraction(selectedId, {
      runId,
      invocationId: data.invocationId,
      hash: data.normalizedArgsHash,
      decision,
    })
      .then(() => data.lane === "agent-session"
        ? loadSharedState()
        : runTurn(selectedId, "", { resumeRunId: runId, mode: agentMode }).then(() => loadSharedState()))
      .catch((decisionError) => {
        setError(decisionError instanceof Error ? decisionError.message : "Could not record decision")
      })
      .finally(() => setDecidingInteractionId(null))
  }

  const sidebar = (
    <NovaSidebar
      user={user}
      sessions={sessions}
      selectedId={selectedId}
      selectedAgentId={selectedAgentId}
      selectedPullId={selectedPullId}
      view={view}
      query={query}
      pendingApprovals={pendingApprovals}
      onQueryChange={setQuery}
      onNavigate={navigate}
      onNewSession={() => navigate("/")}
      onClose={() => {
        if (window.matchMedia("(min-width: 768px)").matches) toggleDesktopSidebar(false)
        else setSidebarOpen(false)
      }}
      threadActions={{
        busy: threadActionBusy,
        onRename: (id, title) => runThreadAction(() => renameThreadById(id, title)),
        onRegenerateTitle: (id) => runThreadAction(() => regenerateThreadTitleById(id)),
        onFork: (item) => runThreadAction(() => forkThreadById(item.id)),
        onDelete: (id) => runThreadAction(() => deleteThreadById(id)),
        onRefresh: (id) => refreshThreadById(id),
      }}
    />
  )

  const content = (
    <MachineSettingsContext.Provider value={machineSettings}>
    <CodexCatalogContext.Provider value={codexCatalog}>
      {view === "connections" ? (
        <ConnectionsView
          connectors={connectors}
          loading={isPending}
          onRefreshConnectors={forceRefreshConnectors}
        />
      ) : view === "settings" ? (
        <SettingsView
          user={user}
          section={settingsSection}
          provider={provider}
          model={model}
          onUseModel={(selection) => {
            handleModelChange(selection)
            navigate("/")
          }}
          onSectionChange={openSettingsSection}
          onBack={() => navigate("/")}
          onNavigate={navigate}
        />
      ) : view === "agents" ? (
        <AgentsView userId={user.id} key={pathname + search} path={pathname} onNavigate={navigate} />
      ) : view === "automations" ? (
        <AutomationsView key={pathname + search} path={pathname} onNavigate={navigate} />
      ) : view === "approvals" ? (
        <ApprovalsView
          approvals={approvals}
          decidingApprovalId={decidingApprovalId}
          onDecision={onDecision}
          onOpenSession={(sessionId) => navigate(`/s/${sessionId}`)}
        />
      ) : view === "pulls" || (view === "pull" && selectedPullId) ? (
        <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
          <div className={cn("h-full min-w-0", selectedPullId && view === "pull" ? "hidden w-[41%] min-w-[320px] max-w-[714px] shrink-0 border-r border-white/[0.08] lg:block" : "w-full")}>
            <PullsView selectedId={view === "pull" ? selectedPullId ?? undefined : undefined} onOpenPull={(id) => navigate(`/pulls/${encodeURIComponent(id)}`)} />
          </div>
          {view === "pull" && selectedPullId ? <div className="h-full min-w-0 flex-1"><PullDetailView key={selectedPullId} pullId={selectedPullId} onBack={() => navigate("/pulls")} /></div> : null}
        </div>
      ) : view === "more" ? (
        <MoreView />
      ) : selectedId && session ? (
        <ThreadView
          session={session}
          projectLocked={embedded || projectLocked || isBotConversation || Boolean(gitWorkspace.workspace) || Boolean(session.githubSource)}
          timeline={timeline}
          approvals={approvals}
          draft={draft}
          references={references}
          onReferencesChange={setReferences}
          localFiles={localFiles}
          onLocalFilesChange={setLocalFiles}
          localProject={gitWorkspace.workspace ? { id: localProject?.id ?? gitWorkspace.workspace.projectId, displayName: gitWorkspace.workspace.path.split(/[\\/]/).pop() ?? "Worktree", rootName: "Worktree", fileCount: gitWorkspace.paths.length, truncated: false, repositoryFullName: localProject?.repositoryFullName ?? null, status: "active", lastUsedAt: null, updatedAt: session.updatedAt, paths: gitWorkspace.paths } : session.githubSource && session.localProject ? { ...session.localProject, paths: gitWorkspace.paths, fileCount: gitWorkspace.paths.length } : localProject ?? session.localProject ?? null}
          terminalWorkspaceId={gitWorkspace.workspace?.id ?? null}
          readWorkspaceFile={gitWorkspace.workspace ? path => gitClient.read(gitWorkspace.workspace!.id, path) : session.githubSource ? async path => (await readGithubSourceFile(session.id, path)).text : undefined}
          writeWorkspaceFile={gitWorkspace.workspace ? (path, content) => gitClient.write(gitWorkspace.workspace!.id, path, content) : session.githubSource ? undefined : async (path, content) => {
            const grant = await ensureLocalWorkspaceWritable()
            if (!grant.ok) throw new Error(grant.error ?? "Could not get write access to the project folder")
            const written = await writeLocalWorkspaceFile(path, content)
            if (!written.ok) throw new Error(written.error)
          }}
          workspaceControls={!embedded ? <GitWorkspaceControls state={gitWorkspace} disabled={isPending || streaming} repositoryFullName={localProject?.repositoryFullName} localRootName={localProject?.rootName} onOpenWorkspace={id => navigate(`/s/${id}`)} workspaceLabels={Object.fromEntries(sessions.map(item => [item.id, sessionTitle(item)]))} agentUsage={<AgentUsage userId={user.id} provider={provider} />}/> : undefined}
          onLocalProjectChange={(workspace) => void handleLocalProjectChange(workspace)}
          onProjectChange={(selection) => void applyProjectSelection(selection)}
          onManageProjects={() => openSettingsSection("projects")}
          streamingText={streamingText}
          streamingUpdates={streamingUpdates}
          streamingToolStarted={streamingToolStarted}
          streamPhase={streamPhase}
          workingSteps={workingSteps}
          streaming={streaming}
          onStop={provider === "local" ? () => eveObserverRef.current?.abort() : eveRunRef.current ? () => {
            const runId = activeRunIdRef.current
            if (!runId || !selectedId) { setError("Wait for the Eve admission ID before cancelling"); return }
            void cancelEveTurn(selectedId, runId).then(() => setStreamPhase("Eve cancellation requested"), () => setError("Cancellation request failed; Eve may still be running"))
          } : undefined}
          workingSince={workingSince}
          completedWorkByRunId={completedWorkByRunId}
          fileProposals={fileProposals}
          applyStatus={applyStatus}
          onApplyProposals={async () => {
            if (!fileProposals.length) return
            if (embedded && (!localProject?.id || getActiveLocalProjectId() !== localProject.id)) {
              setApplyStatus("Open the parent thread’s project folder before applying these changes.")
              return
            }
            if (session.githubSource) {
              setApplyStatus("These changes belong to the selected GitHub source. Start a local worktree thread to apply them on this computer; Nova will not write them into an unbound folder.")
              return
            }
            setApplyStatus("Granting folder access and applying…")
            // interactive:true runs inside this click — browser allows write + picker.
            const managed = !embedded ? await ensureGitWorkspace(selectedId) : null
            const batch = managed ? await gitClient.apply(managed, fileProposals) : await applyFileProposalsLocally(fileProposals, { interactive: true })
            setApplyStatus(batch.message)
            setWorkingSteps((steps) => {
              const next = reduceWorkingSteps(steps, { type: "status", message: batch.message })
              workingStepsRef.current = next
              return next
            })
            if (batch.applied > 0 && localProject) {
              // Refresh project meta so the panel sees new paths.
              setLocalProject({
                ...localProject,
                fileCount: Math.max(localProject.fileCount, (localProject.paths?.length ?? 0)),
              })
            }
          }}
          loading={isPending || (isBotConversation && !agentChatAgent)}
          decidingApprovalId={decidingApprovalId}
          detailsOpen={detailsOpen}
          model={model}
          provider={provider}
          effort={effort}
          mode={agentMode}
          onDraftChange={setDraft}
          onModelChange={handleModelChange}
          onEffortChange={handleEffortChange}
          onModeChange={chooseAgentMode}
          onSubmit={submitFollowUp}
          onRefresh={() => {
            void loadSession(selectedId, true)
            void loadSharedState()
          }}
          onToggleDetails={() => setDetailsOpen((value) => !value)}
          onDecision={onDecision}
           onInteractionAnswer={onInteractionAnswer}
           onInteractionDecision={onInteractionDecision}
           decidingInteractionId={decidingInteractionId}
           onResumeInterrupted={selectedId ? () => {
             void runTurn(selectedId, "Continue where you left off.", { mode: agentMode })
           } : undefined}
          botAgent={isBotConversation}
          handoffControl={!embedded && !session.agentId ? <AgentHandoff sourceSessionId={session.id} userId={user.id} onCreated={(created) => { setSessions((current) => [created, ...current.filter((item) => item.id !== created.id)]); navigate(`/agents/${created.agentId}/chats/${created.id}`) }} /> : undefined}
          agentName={agentChatAgent?.name ?? "Agent"}
          threadPreferences={threadPrefs}
          onThreadPreferencesChange={updateThreadPrefs}
          onRenameThread={(title) => runThreadAction(() => handleRenameThread(title))}
          onRegenerateThreadTitle={() => runThreadAction(handleRegenerateThreadTitle)}
          onForkThread={() => runThreadAction(handleForkThread)}
          onDeleteThread={() => runThreadAction(handleDeleteThread)}
          threadActionBusy={threadActionBusy}
        />
      ) : selectedId && (isPending || streaming) ? (
        <div className="flex h-full items-center justify-center text-[12px] text-[#5c5c5c]">
          <div className="mr-2 size-3 animate-spin rounded-full border border-[#2a2a2a] border-t-[#2dd4bf]" />
          {streaming ? "Nova is working…" : "Loading thread…"}
        </div>
      ) : embedded ? (
        <div className="flex h-full flex-col justify-center px-6">
          <div className="mx-auto w-full max-w-[720px]">
            <h2 className="mb-2 text-center text-xl font-medium">Start a side thread</h2>
            <p className="mb-8 text-center text-sm text-[#888]">Explore a direction without adding it to this conversation.</p>
            <Composer value={draft} onChange={setDraft} onSubmit={() => {
              if (draft.trim() || localFiles.length) void startThread(draft.trim() || "Please review the attached local files.", references, localFiles)
            }} disabled={isPending || Boolean(selectedId)} model={model} provider={provider} effort={effort} mode={agentMode}
              onModelChange={handleModelChange} onEffortChange={handleEffortChange} onModeChange={chooseAgentMode}
              references={references} onReferencesChange={setReferences} localFiles={localFiles} onLocalFilesChange={setLocalFiles} projectLocked
              placeholder="Message your side thread…" />
          </div>
        </div>
      ) : (
        <div className="relative flex h-full min-h-0 flex-col">
          <WorkspaceLayout
            open={homeWorkspaceOpen}
            renderWorkspace={(expanded, onToggleExpanded) => (
              <HomeWorkspacePanel
                localProject={localProject}
                readWorkspaceFile={gitWorkspace.workspace ? (path) => gitClient.read(gitWorkspace.workspace!.id, path) : undefined}
                browserSessionId={sessions[0]?.id ?? null}
                expanded={expanded}
                onToggleExpanded={onToggleExpanded}
                onClose={() => setHomeWorkspaceOpen(false)}
              />
            )}
          >
            <div className="relative h-full min-h-0">
              <EmptyHome
                onStart={startThread}
                busy={isPending || streaming}
                model={model}
                provider={provider}
                effort={effort}
                mode={agentMode}
                onModelChange={handleModelChange}
                onEffortChange={handleEffortChange}
                onModeChange={chooseAgentMode}
                onProjectChange={(selection) => void applyProjectSelection(selection)}
                onManageProjects={() => openSettingsSection("projects")}
                localProject={localProject}
                workspaceControls={<GitWorkspaceControls state={gitWorkspace} disabled={isPending || streaming} repositoryFullName={localProject?.repositoryFullName} localRootName={localProject?.rootName} onOpenWorkspace={id => navigate(`/s/${id}`)} workspaceLabels={Object.fromEntries(sessions.map(item => [item.id, sessionTitle(item)]))} agentUsage={<AgentUsage userId={user.id} provider={provider} />}/>}
              />
              <button
                type="button"
                onClick={() => setHomeWorkspaceOpen((open) => !open)}
                aria-label={homeWorkspaceOpen ? "Close workspace" : "Open workspace"}
                aria-pressed={homeWorkspaceOpen}
                className={cn(
                  "absolute right-3 top-3 z-10 flex size-8 items-center justify-center rounded-md transition",
                  homeWorkspaceOpen ? "bg-white/[0.07] text-[#ededf0]" : "text-[#92929b] hover:bg-white/[0.05] hover:text-[#c8c8c8]",
                )}
              >
                <PanelRight className="size-4" />
              </button>
            </div>
          </WorkspaceLayout>
        </div>
      )}
    </CodexCatalogContext.Provider>
    </MachineSettingsContext.Provider>
  )

  if (embedded) return (
    <div className="relative h-full min-h-0">
      {content}
      {error ? <button type="button" onClick={() => setError(null)} className="absolute bottom-2 left-2 right-2 rounded border border-red-500/20 bg-[#1a1010] p-2 text-xs text-red-300">{error}</button> : null}
    </div>
  )

  if (view === "settings") {
    return (
      <main className="nova-workspace dark flex h-dvh min-h-[400px] overflow-hidden bg-[#0c0c0d] text-[#e8e8e8]">
        <NavigationRail view={view} onNavigate={navigate} feedback={feedbackDiagnostics} />
        <div className="min-h-0 min-w-0 flex-1">{content}</div>
        <CommandMenu
          open={commandOpen}
          onOpenChange={setCommandOpen}
          threads={paletteThreads}
          combos={shortcutCombos}
          onCommand={runAppCommand}
          onOpenThread={(id) => {
            setCommandOpen(false)
            navigate(`/s/${id}`)
          }}
        />
        {error ? (
          <button
            type="button"
            onClick={() => setError(null)}
            className="absolute bottom-5 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg border border-red-500/20 bg-[#1a1010] px-3 py-2 text-left text-[12px] text-red-300 shadow-xl"
          >
            <X className="size-3.5 shrink-0" />
            {error}
          </button>
        ) : null}
      </main>
    )
  }

  return (
    <main className="nova-workspace dark flex h-dvh min-h-[400px] overflow-hidden bg-[#0c0c0d] text-[#e8e8e8]">
      <NavigationRail view={view} onNavigate={navigate} sidebarOpen={desktopSidebarOpen} onToggleSidebar={() => toggleDesktopSidebar(!desktopSidebarOpen)} feedback={feedbackDiagnostics} />
      {/* Desktop sidebar — flush left like Capy */}
      {desktopSidebarOpen ? <div className="hidden md:flex">{sidebar}</div> : null}

      {/* Mobile drawer */}
      {sidebarOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden">
          {sidebar}
          <button
            type="button"
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="flex-1 bg-black/70 backdrop-blur-sm"
          />
        </div>
      ) : null}

      {/* Main stage: inset rounded panel */}
      <div className={cn("relative flex min-w-0 flex-1 flex-col pb-0 pr-0 pt-0 md:py-2 md:pr-2", !desktopSidebarOpen && "md:pl-2")}>
        <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden border-0 bg-[#0e0e10] md:rounded-xl md:border md:border-white/[0.08]">
          {/* Mobile top bar */}
          <div className="flex h-11 shrink-0 items-center border-b border-white/[0.05] px-3 md:hidden">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="flex size-8 items-center justify-center rounded-md text-[#5c5c5c] hover:bg-white/[0.04] hover:text-[#a0a0a0]"
              aria-label="Open menu"
            >
              <Menu className="size-4" />
            </button>
            <div className="ml-2 flex items-center gap-2">
              <NovaMark size="sm" />
              <span className="text-[13px] font-medium">Nova</span>
            </div>
            <button
              type="button"
              className="ml-auto flex h-7 items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] text-[#a0a0a0]"
            >
              <MessageSquare className="size-3" />
              Chat
            </button>
          </div>

          <div className="min-h-0 flex-1">
            {selectedId && view === "session" ? (
              <SideThreadGroup key={selectedId} parentId={selectedId} title={session ? sessionTitle(session) : "Thread"} onProjectLock={setProjectLocked} newThreadSignal={sideThreadSignal}
                focusSessionId={sideThreadFocus?.parentId === selectedId ? sideThreadFocus.sessionId : null} onFocusSession={clearSideThreadFocus} refreshSignal={sideThreadRefreshSignal}
                renderSideThread={(id, onCreated) => <NovaApp initialSessions={initialSessions} user={user} embedded parentSessionId={selectedId} initialSessionId={id} onSideSessionCreated={onCreated} />}>
                {content}
              </SideThreadGroup>
            ) : content}
          </div>

          {error ? (
            <button
              type="button"
              onClick={() => setError(null)}
              className="absolute bottom-5 left-1/2 z-20 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg border border-red-500/20 bg-[#1a1010] px-3 py-2 text-left text-[12px] text-red-300 shadow-xl"
            >
              <X className="size-3.5 shrink-0" />
              {error}
            </button>
          ) : null}
        </section>
      </div>
      <CommandMenu
        open={commandOpen}
        onOpenChange={setCommandOpen}
        threads={paletteThreads}
        combos={shortcutCombos}
        onCommand={runAppCommand}
        onOpenThread={(id) => {
          setCommandOpen(false)
          navigate(`/s/${id}`)
        }}
      />
    </main>
  )
}
