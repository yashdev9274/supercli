"use client"

import { creationAttempt, clearCreationAttempt } from "../creation-attempt"
import { DEFAULT_AGENT_CAPABILITIES } from "../../nova/agents/capabilities"
import { AgentCapabilitySettings } from "./agent-capability-settings"
import { AgentFacts } from "./agent-facts"

import { AgentTasks } from "./agent-tasks"
import { AgentSkills } from "./agent-skills"
import { AgentHostPicker } from "./agent-host-picker"

import { useEffect, useMemo, useRef, useState } from "react"
import { BotAvatar, botAvatarTypes, type BotAvatarType } from "bot-avatars"
import { Brain, Bot, Check, ChevronDown, Loader2, Plus, Search, Trash2, X } from "@/modules/nova-web/nova-icons"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { createAgent, createSession, deleteAgent, deleteAgentMemory, getAgent, listAgents, listSessions, searchAgentMemory, updateAgent } from "@/modules/nova-web/api"
import { agentReadiness, type AgentReadiness } from "../agent-readiness"
import { AgentMemoryHealthCard } from "./agent-memory-health"
import { AgentMemoryJobs } from "./agent-memory-jobs"
import { useCodexCatalog } from "@/modules/nova-web/codex-catalog"
import { codexModelEntries } from "@/modules/nova-web/model-settings"
import { CLOUD_MODELS, modelChipLabel, NOVA_EFFORTS, CODEX_EFFORT_LABELS, type HarnessProvider, type NovaEffort, type NovaModelEntry } from "@/modules/nova-web/models"
import { PROVIDER_INTEGRATION_BY_ID } from "@/modules/nova-web/provider-integrations"
import { modelLogo, PROVIDER_LOGOS } from "@/modules/nova-web/model-logos"
import { useProviderConnectionStates } from "@/modules/nova-web/components/provider-connections"
import { usePaidFeatureGate } from "@/modules/nova-web/plan-gate"
import { sessionTitle, type AgentSessionSummary, type NovaAgent } from "@/modules/nova-web/types"

const button = "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#151517] px-3 text-xs text-neutral-300 transition-colors hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"
const field = "w-full rounded-lg border border-white/[0.08] bg-[#151517] px-3.5 py-3 text-[13px] leading-[1.3] text-neutral-200 outline-none placeholder:text-neutral-500 focus:border-neutral-500"

export function AgentsView({ path, onNavigate, userId }: { path: string; userId: string; onNavigate: (href: string) => void }) {
  const connections = useProviderConnectionStates()
  const codex = useCodexCatalog()
  const { ensurePaid, planModal } = usePaidFeatureGate()
  const readinessFor = (agent: NovaAgent) => agentReadiness(agent, connections, codex)
  const routeParts = path.replace("/nova-app-internal", "").split("/").filter(Boolean)
  const segment = routeParts[1] ?? null
  const creating = segment === "new"
  const selectedAgentId = segment && !creating ? segment : null
  const memoryRoute = routeParts[2] === "memory"
  const [agents, setAgents] = useState<NovaAgent[]>([])
  const [selectedAgent, setSelectedAgent] = useState<NovaAgent | null>(null)
  const [chats, setChats] = useState<AgentSessionSummary[]>([])
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const creationBusy = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState({ name: "", description: "", instructions: "", provider: "supercode", model: CLOUD_MODELS[0]?.id ?? "", effort: "high" as NovaEffort, avatarType: "clover", avatarColor: "#3b93ed" })
  const [avatarType, setAvatarType] = useState<BotAvatarType>("clover")
  const [avatarColor, setAvatarColor] = useState("#3b93ed")
  const [memoryQuery, setMemoryQuery] = useState("")
  const [memoryMatches, setMemoryMatches] = useState<Array<{ id: string; content: string; metadata: Record<string, unknown>; similarity: number }>>([])
  const [memoryLoading, setMemoryLoading] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setSelectedAgent(null)
    setChats([])
    void Promise.all([
      listAgents(),
      selectedAgentId ? getAgent(selectedAgentId) : Promise.resolve(null),
      selectedAgentId ? listSessions(undefined, selectedAgentId) : Promise.resolve({ sessions: [] }),
    ])
      .then(([agentData, detail, chatData]) => {
        if (controller.signal.aborted) return
        setAgents(agentData.agents)
        setSelectedAgent(detail?.agent ?? null)
        setChats(chatData.sessions)
      })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not load agents") })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [selectedAgentId])

  useEffect(() => {
    if (!selectedAgentId || !memoryRoute || !memoryQuery.trim()) {
      setMemoryMatches([])
      setMemoryLoading(false)
      return
    }
    const controller = new AbortController()
    setMemoryLoading(true)
    const timer = setTimeout(() => {
    void searchAgentMemory(selectedAgentId, memoryQuery, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setMemoryMatches(data.memories) })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not search memory") })
      .finally(() => { if (!controller.signal.aborted) setMemoryLoading(false) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [memoryQuery, memoryRoute, selectedAgentId])

  async function startCreateAgent() {
    if (await ensurePaid()) onNavigate("/agents/new")
  }

  async function save() {
    if (!draft.name.trim() || (!draft.instructions.trim() && !draft.description.trim()) || busy) return
    if (!(await ensurePaid()) || creationBusy.current) return
    creationBusy.current = true
    setBusy(true)
    setError(null)
    try {
      const input = { ...draft, instructions: draft.instructions.trim() || draft.description.trim(), provider: draft.provider, model: draft.model, avatarType, avatarColor }
      const data = await createAgent({ ...input, clientRequestId: creationAttempt(userId, "agent-profile", input) })
      clearCreationAttempt(userId, "agent-profile")
      setAgents((current) => [data.agent, ...current.filter((item) => item.id !== data.agent.id)])
      setDraft({ name: "", description: "", instructions: "", provider: "supercode", model: CLOUD_MODELS[0]?.id ?? "", effort: "high", avatarType: "clover", avatarColor: "#3b93ed" })
      setAvatarType("clover")
      setAvatarColor("#3b93ed")
      onNavigate(`/agents/${data.agent.id}`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not create agent")
    } finally {
      creationBusy.current = false
      setBusy(false)
    }
  }

  async function openAgentChat(agent: NovaAgent) {
    const objective = `Chat with ${agent.name}`
    const scope = `agent-chat:${agent.id}`
    const data = await createSession(objective, { agentId: agent.id, mode: "agent", clientRequestId: creationAttempt(userId, scope, { objective, agentId: agent.id }) })
    clearCreationAttempt(userId, scope)
    onNavigate(`/agents/${agent.id}/chats/${data.session.id}`)
  }

  async function openNewChat() {
    if (!selectedAgent || busy || creationBusy.current) return
    creationBusy.current = true
    setBusy(true)
    setError(null)
    try {
      await openAgentChat(selectedAgent)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not open agent chat")
    } finally {
      creationBusy.current = false
      setBusy(false)
    }
  }

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return agents
    return agents.filter((agent) => `${agent.name} ${agent.description}`.toLowerCase().includes(normalized))
  }, [agents, query])

  return (
    <div data-slot="agents" className="flex h-full min-h-0 flex-col bg-[#0e0e10] text-[13px] text-neutral-200">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-4 sm:px-6">
        <button type="button" onClick={() => onNavigate("/agents")} className={cn("text-xs hover:text-white", creating || selectedAgentId ? "text-neutral-500" : "text-neutral-200")}>Agents</button>
        {creating ? <><span className="text-neutral-500">/</span><span className="text-xs">New agent</span></> : selectedAgent ? <><span className="text-neutral-500">/</span><span className="truncate text-xs">{selectedAgent.name}</span></> : null}
        <div className="ml-auto">
          {creating ? <div className="flex items-center gap-2"><button type="button" className="text-xs text-neutral-400 hover:text-white" onClick={() => onNavigate("/agents")}>Cancel</button><button type="button" className={button} disabled={busy || !draft.name.trim() || (!draft.instructions.trim() && !draft.description.trim())} onClick={() => void save()}>{busy ? <Loader2 className="size-3 animate-spin" /> : null}Create agent</button></div> : <button type="button" aria-label="Create agent" className="rounded p-1 text-neutral-500 hover:text-white" onClick={() => void startCreateAgent()}><Plus className="size-3.5" /></button>}
        </div>
      </header>

      {error ? <div role="alert" className="m-3 flex items-center gap-3 rounded-md border border-red-400/20 bg-red-400/5 px-3 py-2 text-xs text-red-300">{error}<button type="button" className="ml-auto" aria-label="Dismiss error" onClick={() => setError(null)}><X className="size-3" /></button></div> : null}

      {creating ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-[#0e0e10] px-5 pb-14 pt-10 sm:px-10">
          <div className="mx-auto flex w-full max-w-[680px] flex-col items-center">
            <div className="relative flex size-32 items-center justify-center rounded-full bg-[#151517] before:absolute before:inset-2 before:rounded-full before:border before:border-white/[0.05]">
              <BotAvatar type={avatarType} color={avatarColor} state="default" size={112} seed={0.17} interactive={false} className="relative z-10" />
            </div>
            <div className="mt-4 flex max-w-full flex-wrap justify-center gap-2">
              {AGENT_COLORS.map((color) => <button key={color} type="button" aria-label={`Use ${color} avatar color`} aria-pressed={avatarColor === color} onClick={() => setAvatarColor(color)} className={cn("size-5 rounded-full border transition-transform hover:scale-110", avatarColor === color ? "border-white ring-2 ring-[#3b93ed]/60 ring-offset-2 ring-offset-[#181818]" : "border-transparent")} style={{ backgroundColor: color }} />)}
            </div>
            <div className="mt-4 flex max-w-full gap-1 overflow-x-auto rounded-xl bg-[#151517] p-1">
              {botAvatarTypes.map((type) => <button key={type} type="button" aria-label={`Use ${type} avatar`} aria-pressed={avatarType === type} onClick={() => setAvatarType(type)} className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg transition", avatarType === type ? "bg-white/[0.08] ring-1 ring-white/20" : "hover:bg-white/[0.07]")}><BotAvatar type={type} color={avatarColor} size={28} paused interactive={false} /></button>)}
            </div>
            <div className="mt-5 w-full space-y-4">
              <label className="block text-xs text-neutral-300">Name <span className="text-red-400">*</span><input aria-label="Agent name" autoFocus maxLength={120} className={cn(field, "mt-2 bg-[#151517]")} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Trip Planner" /></label>
              <label className="block text-xs text-neutral-300">What should this agent help with?<textarea aria-label="Agent description" maxLength={500} className={cn(field, "mt-2 min-h-20 resize-y bg-[#151517]")} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="Compare options and turn rough ideas into a practical plan." /></label>
              <div className="w-full"><span className="mb-2 block text-xs text-neutral-300">Model</span><AgentModelPicker provider={draft.provider as HarnessProvider} model={draft.model} effort={draft.effort} onEffortChange={(effort) => setDraft({ ...draft, effort })} onChange={(selection) => setDraft({ ...draft, provider: selection.provider, model: selection.model })} /></div>
              <label className="block text-xs text-neutral-300">Instructions <span className="text-neutral-500">(optional if the description is enough)</span><textarea aria-label="Agent instructions" maxLength={20_000} className={cn(field, "mt-2 min-h-28 resize-y bg-[#151517]")} value={draft.instructions} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} placeholder="Describe what this agent should do, how it should work, and what it should avoid." /></label>
            </div>
            <button type="button" className="mt-5 h-10 rounded-lg border border-white/[0.08] bg-[#252529] px-8 text-[13px] font-medium text-[#e8e8e8] transition hover:bg-[#303035] disabled:cursor-not-allowed disabled:opacity-40" disabled={busy || !draft.name.trim() || (!draft.instructions.trim() && !draft.description.trim())} onClick={() => void save()}>{busy ? <Loader2 className="mr-2 inline size-3.5 animate-spin" /> : null}Create agent</button>
            <div className="mt-20 w-full"><p className="mb-3 text-xs text-neutral-500">Suggestions</p><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">{AGENT_SUGGESTIONS.map((suggestion) => <button key={suggestion.name} type="button" onClick={() => setDraft({ ...draft, name: suggestion.name, description: suggestion.description, instructions: suggestion.instructions })} className="group flex min-h-24 items-center gap-3 rounded-xl border border-white/[0.08] bg-[#151517] p-4 text-left transition hover:border-white/15 hover:bg-white/[0.04]"><BotAvatar type={suggestion.type} color={suggestion.color} size={42} paused interactive={false} /><span className="min-w-0"><span className="block text-sm text-neutral-200 group-hover:text-white">{suggestion.name}</span><span className="mt-1 block text-xs leading-4 text-neutral-500">{suggestion.description}</span></span></button>)}</div></div>
          </div>
        </div>
      ) : selectedAgent && memoryRoute ? (
        <AgentMemoryView agent={selectedAgent} query={memoryQuery} matches={memoryMatches} loading={memoryLoading} onQueryChange={setMemoryQuery} onBack={() => onNavigate(`/agents/${selectedAgent.id}`)} onDelete={async (id) => { await deleteAgentMemory(selectedAgent.id, id); setMemoryMatches((current) => current.filter((item) => item.id !== id)) }} />
      ) : selectedAgent ? (
        <AgentDetail key={selectedAgent.id} agent={selectedAgent} readiness={readinessFor(selectedAgent)} onRepair={() => onNavigate("/settings?section=models")} chats={chats} busy={busy} onNewChat={() => void openNewChat()} onOpenChat={(id) => onNavigate(`/agents/${selectedAgent.id}/chats/${id}`)} onOpenMemory={() => onNavigate(`/agents/${selectedAgent.id}/memory`)} onAgentChange={setSelectedAgent} onDeleted={() => onNavigate("/agents")} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-12 pt-10 sm:px-10 sm:pt-14">
          <div className="mx-auto max-w-[840px]">
            <div className="flex items-center justify-between gap-3"><div><h1 className="text-[22px] font-medium tracking-[-0.025em]">Agents</h1><p className="mt-1 text-sm text-neutral-500">Personal agents with their own instructions and task history.</p></div><button type="button" className={button} onClick={() => void startCreateAgent()}><Plus className="size-3.5" />New agent</button></div>
            <div className="mt-6 flex h-9 items-center gap-2 rounded-lg border border-white/[0.08] bg-[#151517] px-3 text-neutral-500"><Search className="size-3.5" /><input aria-label="Search agents" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search agents" className="min-w-0 flex-1 bg-transparent text-xs text-neutral-200 outline-none placeholder:text-neutral-500" /></div>
            {loading ? (selectedAgentId ? <AgentDetailSkeleton /> : <AgentsGridSkeleton />) : filtered.length ? <div className="mt-4 grid gap-2 sm:grid-cols-2">{filtered.map((agent) => <AgentCard key={agent.id} agent={agent} readiness={readinessFor(agent)} onOpen={() => onNavigate(`/agents/${agent.id}`)} />)}</div> : <div className="mt-4 rounded-xl border border-dashed border-white/[0.08] px-6 py-16 text-center"><Bot className="mx-auto size-6 text-neutral-500" /><p className="mt-3 text-sm text-neutral-300">{query ? "No agents match your search" : "Create your first agent"}</p><p className="mt-1 text-xs text-neutral-500">Each agent has its own instructions and task history.</p>{!query ? <button type="button" className={cn(button, "mt-5")} onClick={() => void startCreateAgent()}><Plus className="size-3.5" />New agent</button> : null}</div>}
          </div>
        </div>
      )}
      {planModal}
    </div>
  )
}

function AgentDetail({ agent, readiness, onRepair, chats, busy, onNewChat, onOpenChat, onOpenMemory, onAgentChange, onDeleted }: { agent: NovaAgent; readiness: AgentReadiness; onRepair: () => void; chats: AgentSessionSummary[]; busy: boolean; onNewChat: () => void; onOpenChat: (id: string) => void; onOpenMemory: () => void; onAgentChange: (agent: NovaAgent) => void; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState({ capabilities: agent.capabilities ?? DEFAULT_AGENT_CAPABILITIES, executionHost: agent.executionHost ?? { kind: "cloud" as const }, name: agent.name, description: agent.description, instructions: agent.instructions, provider: agent.provider, model: agent.model, effort: agent.effort as NovaEffort })
  const [showDelete, setShowDelete] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const saveAgent = async () => { setSaving(true); try { const result = await updateAgent(agent.id, draft); onAgentChange(result.agent); setEditing(false); setActionError(null) } catch { setActionError("Could not save this agent. Please retry.") } finally { setSaving(false) } }
  const archiveAgent = async () => { setSaving(true); try { const result = await updateAgent(agent.id, { status: "archived" }); onAgentChange(result.agent); setActionError(null) } catch { setActionError("Could not archive this agent. Please retry.") } finally { setSaving(false) } }
  const removeAgent = async () => { setSaving(true); try { await deleteAgent(agent.id); onDeleted() } catch { setActionError("Could not delete this agent. Please retry.") } finally { setSaving(false) } }
  return <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-12 pt-10 sm:px-10 sm:pt-14"><div className="mx-auto max-w-[840px]"><div className="flex items-start gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-neutral-300"><Bot className="size-5" /></span><div><h1 className="text-[22px] font-medium tracking-[-0.025em]">{agent.name}</h1><p className="mt-1 text-sm text-neutral-500">{agent.description || "Personal Nova agent"}</p></div></div><p role="status" className="mt-4 text-xs text-neutral-400">{readiness.label} · {readiness.detail}</p>{readiness.available === false ? <button type="button" className={cn(button, "mt-3")} onClick={() => readiness.repair === "agent" ? setEditing(true) : onRepair()}>{readiness.repair === "agent" ? "Edit agent settings" : "Open Models settings"}</button> : null}<div className="mt-4 flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || saving || readiness.available === false} onClick={onNewChat}>New chat</button><button type="button" className={button} onClick={() => setEditing((value) => !value)}>{editing ? "Cancel" : "Edit agent"}</button><button type="button" className={cn(button, "text-amber-300")} disabled={saving} onClick={() => void archiveAgent()}>Archive</button><button type="button" className={cn(button, "text-red-300")} disabled={saving} onClick={() => setShowDelete(true)}>Delete</button></div>{actionError ? <p role="alert" className="mt-3 text-xs text-red-300">{actionError}</p> : null}{editing ? <div className="mt-5 space-y-3 rounded-xl border border-white/[0.08] bg-[#151517] p-4"><input aria-label="Edit agent name" className={field} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /><input aria-label="Edit agent description" className={field} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /><textarea aria-label="Edit agent instructions" className={cn(field, "min-h-32 resize-y")} value={draft.instructions} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} /><AgentModelPicker provider={draft.provider as HarnessProvider} model={draft.model} effort={draft.effort} onEffortChange={(effort) => setDraft({ ...draft, effort })} onChange={(selection) => setDraft({ ...draft, provider: selection.provider, model: selection.model })} /><AgentCapabilitySettings value={draft.capabilities} onChange={(capabilities) => setDraft({ ...draft, capabilities })} /><AgentHostPicker userId={agent.ownerUserId} value={draft.executionHost} onChange={(executionHost) => setDraft({ ...draft, executionHost })} /><button type="button" className={button} disabled={saving || !draft.name.trim() || !draft.instructions.trim()} onClick={() => void saveAgent()}>{saving ? <Loader2 className="size-3 animate-spin" /> : null}Save changes</button></div> : null}{showDelete ? <div className="mt-3 rounded-lg border border-red-400/20 bg-red-400/5 p-3 text-xs text-red-200">Delete this agent permanently? Hosted history deletion completes separately when its service is available. <button type="button" className="ml-2 underline" disabled={saving} onClick={() => void removeAgent()}>Delete permanently</button><button type="button" className="ml-2 underline" onClick={() => setShowDelete(false)}>Cancel</button></div> : null}<button type="button" onClick={onOpenMemory} className={cn(button, "mt-5")}>Manage memory</button><AgentTasks agentId={agent.id} onOpen={onOpenChat} /><AgentSkills key={`${agent.id}:${agent.updatedAt}`} agentId={agent.id} /><div className="mt-8 flex items-center justify-between"><h2 className="text-sm font-medium text-neutral-300">Agent chats</h2><span className="text-xs text-neutral-500">{chats.length}</span></div>{chats.length ? <div className="mt-3 space-y-2">{chats.map((chat) => <button key={chat.id} type="button" onClick={() => onOpenChat(chat.id)} className="flex w-full items-center justify-between rounded-lg border border-white/[0.08] bg-[#151517] px-3 py-3 text-left hover:border-white/20"><span className="min-w-0 truncate text-xs text-neutral-300">{sessionTitle(chat)}</span><span className="ml-3 shrink-0 text-[11px] text-neutral-500">{new Date(chat.updatedAt).toLocaleDateString()}</span></button>)}</div> : <div className="mt-3 rounded-xl border border-dashed border-white/[0.08] px-6 py-10 text-center"><p className="text-xs text-neutral-500">No chats yet. Open a new chat to get started.</p></div>}</div></div>
}
function AgentsGridSkeleton() {
  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-2" aria-busy="true" aria-label="Loading agents">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="rounded-xl border border-white/[0.08] bg-[#151517] p-4">
          <div className="flex items-start gap-3"><Skeleton className="size-10 shrink-0 rounded-lg" /><div className="min-w-0 flex-1 space-y-2"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-2.5 w-1/4" /></div></div>
          <Skeleton className="mt-4 h-3 w-full" /><Skeleton className="mt-2 h-3 w-3/4" /><Skeleton className="mt-3 h-2.5 w-1/3" />
        </div>
      ))}
    </div>
  )
}

function AgentDetailSkeleton() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-12 pt-10 sm:px-10 sm:pt-14" aria-busy="true" aria-label="Loading agent">
      <div className="mx-auto max-w-[840px]">
        <div className="flex items-start gap-3"><Skeleton className="size-10 shrink-0 rounded-xl" /><div className="space-y-2"><Skeleton className="h-6 w-48" /><Skeleton className="h-3.5 w-64 max-w-full" /></div></div>
        <div className="mt-4 flex flex-wrap gap-2">{[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-8 w-24 rounded-md" />)}</div>
        <Skeleton className="mt-5 h-9 w-32 rounded-md" />
        <div className="mt-8 flex items-center justify-between"><Skeleton className="h-4 w-24" /><Skeleton className="h-3 w-8" /></div>
        <div className="mt-3 space-y-2">{[0, 1, 2].map((item) => <Skeleton key={item} className="h-14 w-full rounded-lg" />)}</div>
      </div>
    </div>
  )
}

export function AgentCard({ agent, readiness, onOpen }: { agent: NovaAgent; readiness: AgentReadiness; onOpen: () => void }) {
  return <button type="button" onClick={onOpen} className="group rounded-xl border border-white/[0.08] bg-[#151517] p-4 text-left transition hover:border-white/20 hover:bg-white/[0.045] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-400"><div className="flex items-start gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.04]"><BotAvatar type={(agent.avatarType as BotAvatarType) || avatarForAgent(agent)} color={agent.avatarColor || colorForAgent(agent)} size={34} state="default" seed={agent.id.length / 10} interactive={false} /></span><div className="min-w-0 flex-1"><p className="truncate font-medium text-neutral-200 group-hover:text-white">{agent.name}</p><p title={readiness.detail} className={cn("mt-1 text-[11px]", readiness.available === false ? "text-amber-300" : "text-neutral-400")}>{readiness.label}</p></div></div>{agent.description ? <p className="mt-4 line-clamp-2 text-xs leading-5 text-neutral-500">{agent.description}</p> : null}<p className="mt-3 truncate text-[11px] text-neutral-500">{modelChipLabel(agent.provider, agent.model)}</p></button>
}


export const AGENT_COLORS = ["#3b93ed", "#ef4444", "#f59e0b", "#facc15", "#84cc16", "#34d399", "#2dd4bf", "#38bdf8", "#6366f1", "#8b5cf6", "#d946ef", "#fb7185", "#9f1239", "#a16207", "#d6b98c", "#a3a3a3"]

const AGENT_SUGGESTIONS: Array<{ name: string; description: string; instructions: string; type: BotAvatarType; color: string }> = [
  { name: "Inbox Helper", description: "Drafts replies and keeps follow-ups from slipping.", instructions: "Triage messages, draft concise replies, and call out anything that needs my decision.", type: "square", color: "#ec4899" },
  { name: "Trip Planner", description: "Compares options and builds practical itineraries.", instructions: "Compare travel options, surface trade-offs, and turn rough ideas into a day-by-day itinerary.", type: "clover", color: "#3b93ed" },
  { name: "Personal Organizer", description: "Turns notes, errands, and tasks into a simple plan.", instructions: "Organize notes and errands into a prioritized plan with clear next actions.", type: "star", color: "#facc15" },
  { name: "Shopping Scout", description: "Compares products, prices, and reviews before I buy.", instructions: "Compare products by price, quality, reviews, and fit for my requirements.", type: "blob", color: "#34d399" },
  { name: "Writing Partner", description: "Drafts messages and documents in a natural voice.", instructions: "Help draft clear, natural writing while preserving my intent and tone.", type: "circle", color: "#f59e0b" },
]

function avatarForAgent(agent: Pick<NovaAgent, "id" | "name">): BotAvatarType {
  return botAvatarTypes[agent.name.length % botAvatarTypes.length] ?? "clover"
}

function colorForAgent(agent: Pick<NovaAgent, "id" | "name">) {
  return AGENT_COLORS[agent.id.length % AGENT_COLORS.length] ?? AGENT_COLORS[0]
}

type AgentProviderGroup = {
  id: HarnessProvider
  label: string
  version?: string
  glyph: string
  models: NovaModelEntry[]
}

export function AgentModelPicker({ provider, model, effort, onChange, onEffortChange }: { provider: HarnessProvider; model: string; effort: NovaEffort; onChange: (selection: { provider: HarnessProvider; model: string }) => void; onEffortChange: (effort: NovaEffort) => void }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeProvider, setActiveProvider] = useState<HarnessProvider>(provider)
  const codex = useCodexCatalog()
  const connections = useProviderConnectionStates()
  const groups = useMemo<AgentProviderGroup[]>(() => {
    const next: AgentProviderGroup[] = [{ id: "supercode", label: "Supercode", glyph: "✣", models: CLOUD_MODELS }]
    if (codex.connected) next.push({ id: "codex", label: "OpenAI Codex", glyph: "◎", version: "Subscription", models: codexModelEntries(codex.models) })
    for (const [id, state] of Object.entries(connections.states)) {
      if (!state?.connected || !state.models?.length) continue
      next.push({ id: id as HarnessProvider, label: state.name || PROVIDER_INTEGRATION_BY_ID[id]?.label || id, glyph: id === "cursor" ? "C" : id === "opencode" ? "▣" : id.slice(0, 1).toUpperCase(), version: state.name || undefined, models: state.models.map((entry) => ({ id: entry.id, provider: id as HarnessProvider, label: entry.label, desc: entry.description ?? "Connected model" })) })
    }
    return next
  }, [codex.connected, codex.models, connections.states])
  const activeGroup = groups.find((group) => group.id === activeProvider) ?? groups[0]
  const filteredModels = useMemo(() => {
    const value = query.trim().toLowerCase()
    return (activeGroup?.models ?? []).filter((entry) => !value || `${entry.label} ${entry.id} ${entry.desc}`.toLowerCase().includes(value))
  }, [activeGroup, query])
  const effortOptions = provider === "codex" ? CODEX_EFFORT_LABELS : NOVA_EFFORTS
  const effortLabel = effortOptions.find((item) => item.id === effort)?.label ?? "High"
  const selectedChip = `${modelChipLabel(provider, model)} · ${effortLabel}`

  return <Popover open={open} onOpenChange={(next) => { if (next) setActiveProvider(provider); setOpen(next); if (!next) setQuery("") }}>
    <PopoverTrigger asChild><button type="button" aria-label={`Select model: ${selectedChip}`} className="flex h-11 w-full items-center gap-3 rounded-lg border border-white/[0.08] bg-[#151517] px-3 text-left transition hover:border-white/20"><ProviderLogo provider={provider} model={model} label={groups.find((group) => group.id === provider)?.label ?? "AI"} /><span className="min-w-0 flex-1 truncate text-sm text-neutral-200">{selectedChip}</span><ChevronDown className={cn("size-4 text-neutral-500 transition-transform", open && "rotate-180")} /></button></PopoverTrigger>
    <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} className="nova-dropdown dark flex h-[min(500px,var(--radix-popover-content-available-height))] w-[360px] max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border-white/[0.08] bg-[#151517] p-0 text-[#e8e8e8] shadow-[0_20px_60px_rgba(0,0,0,0.55)]">
      <div className="flex min-h-0 w-full">
        <div className="w-[52px] shrink-0 overflow-y-auto border-r border-white/[0.07] bg-[#151517] py-2">{groups.map((group) => <button key={group.id} type="button" aria-label={group.label} aria-pressed={activeGroup?.id === group.id} onClick={() => setActiveProvider(group.id)} className={cn("mx-auto mb-1 flex size-8 items-center justify-center rounded-lg text-[13px] transition", activeGroup?.id === group.id ? "bg-[#343434] text-white ring-1 ring-white/10" : "text-[#909090] hover:bg-white/[0.07] hover:text-white")}><ProviderLogo provider={group.id} model={group.models[0]?.id ?? ""} label={group.label} compact /></button>)}</div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3"><div className="min-w-0 flex-1"><p className="truncate text-[13px] font-medium text-white">{activeGroup?.label ?? "Model provider"}</p><p className="truncate text-[10px] text-[#777]">{activeGroup?.version ?? `${activeGroup?.models.length ?? 0} models`}</p></div></div>
          <div className="flex h-9 shrink-0 items-center gap-2 px-2"><Search className="size-3.5 text-[#666]" /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search models" aria-label="Search models" className="h-7 min-w-0 flex-1 rounded-md bg-[#2a2a2a] px-2.5 text-[12px] text-white outline-none placeholder:text-[#888]" /></div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1"><p className="px-2 py-1.5 text-[10px] uppercase tracking-[0.08em] text-[#777]">{activeGroup?.label ?? "Models"}</p>{filteredModels.map((entry) => { const active = entry.provider === provider && entry.id === model; return <button key={`${entry.provider}:${entry.id}`} type="button" onClick={() => { onChange({ provider: entry.provider, model: entry.id }); setOpen(false); setQuery("") }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition hover:bg-white/[0.06]"><span className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border", active ? "border-white bg-white text-black" : "border-[#5a5a5a]")}>{active ? <Check className="size-3" /> : null}</span><span className="min-w-0 flex-1 truncate text-[12.5px] text-[#e8e8e8]">{entry.label}</span><span className="max-w-24 truncate text-[10px] text-[#777]">{entry.desc}</span></button> })}{!filteredModels.length ? <p className="px-2 py-6 text-center text-[12px] text-[#777]">No models match</p> : null}</div>
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] px-3 py-2"><span className="text-[11px] text-[#999]">Effort</span><select aria-label="Agent effort" value={effort} onChange={(event) => onEffortChange(event.target.value as NovaEffort)} className="h-7 min-w-28 rounded-md border border-white/[0.08] bg-[#303030] px-2 text-[12px] text-[#e8e8e8] outline-none focus:border-white/30">{effortOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div>
        </div>
      </div>
    </PopoverContent>
  </Popover>
}

function ProviderLogo({ provider, model, label, compact = false }: { provider: HarnessProvider; model: string; label: string; compact?: boolean }) {
  const entry = { id: model, provider, label, desc: label }
  const logo = PROVIDER_LOGOS[provider] ?? modelLogo(entry)
  return <span className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/[0.08] bg-white/[0.08]", compact ? "size-5" : "size-6")}><img src={logo.src} alt={`${label} logo`} className={cn("object-contain", compact ? "size-4" : "size-4.5", logo.monochrome && "brightness-0 invert opacity-80")} /></span>
}

function AgentMemoryView({ agent, query, matches, loading, onQueryChange, onBack, onDelete }: {
  agent: NovaAgent
  query: string
  matches: Array<{ id: string; content: string; metadata: Record<string, unknown>; similarity: number }>
  loading: boolean
  onQueryChange: (value: string) => void
  onBack: () => void
  onDelete: (id: string) => Promise<void>
}) {
  const [deleting, setDeleting] = useState<string | null>(null)
  const [factsRevision, setFactsRevision] = useState(0)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  return <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-12 pt-10 sm:px-10 sm:pt-14"><div className="mx-auto max-w-[840px]"><div className="flex items-center gap-3"><button type="button" className="text-xs text-neutral-500 hover:text-white" onClick={onBack}>← {agent.name}</button><span className="text-neutral-700">/</span><span className="text-xs text-neutral-300">Memory</span></div><div className="mt-7 flex items-start gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-neutral-300"><Brain className="size-5" /></span><div><h1 className="text-[22px] font-medium tracking-[-0.025em]">Agent memory</h1><p className="mt-1 text-sm text-neutral-500">Search and remove durable context stored for {agent.name}.</p></div></div><AgentFacts key={`${agent.id}:${factsRevision}`} agentId={agent.id} /><h2 className="mt-8 text-sm text-neutral-300">Searchable hosted task history</h2><AgentMemoryHealthCard agentId={agent.id} /><AgentMemoryJobs key={agent.id} agentId={agent.id} onFactsChanged={() => setFactsRevision((value) => value + 1)} />{deleteError ? <p role="alert" className="mt-3 text-xs text-red-300">{deleteError}</p> : null}<div className="mt-7 flex h-10 items-center gap-2 rounded-lg border border-white/[0.08] bg-[#151517] px-3 text-neutral-500"><Search className="size-3.5" /><input aria-label="Search agent memory" autoFocus value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Search remembered context" className="min-w-0 flex-1 bg-transparent text-xs text-neutral-200 outline-none placeholder:text-neutral-500" /></div>{!query.trim() ? <div className="mt-4 rounded-xl border border-dashed border-white/[0.08] px-6 py-14 text-center text-xs text-neutral-500">Enter a search to inspect this agent memory.</div> : loading ? <div className="mt-4 space-y-2" aria-busy="true" aria-label="Searching memory">{[0, 1, 2].map((item) => <div key={item} className="rounded-xl border border-white/[0.08] bg-[#151517] p-4"><Skeleton className="h-3 w-full" /><Skeleton className="mt-2 h-3 w-4/5" /><Skeleton className="mt-3 h-2.5 w-32" /></div>)}</div> : matches.length ? <div className="mt-4 space-y-2">{matches.map((match) => <div key={match.id} className="rounded-xl border border-white/[0.08] bg-[#151517] p-4"><div className="flex items-start gap-3"><p className="min-w-0 flex-1 whitespace-pre-wrap text-xs leading-5 text-neutral-300">{match.content}</p><button type="button" aria-label="Delete memory" className="shrink-0 rounded p-1 text-neutral-500 hover:text-red-300 disabled:opacity-40" disabled={deleting === match.id} onClick={() => { setDeleting(match.id); setDeleteError(null); void onDelete(match.id).catch(() => setDeleteError("Could not delete this memory. Retry when the memory service is available.")).finally(() => setDeleting(null)) }}><Trash2 className="size-3.5" /></button></div><div className="mt-3 text-[10px] uppercase tracking-[0.12em] text-neutral-500">{typeof match.metadata.sessionId === "string" && match.metadata.sessionId ? <a className="mr-3 underline" href={`/agents/${encodeURIComponent(agent.id)}/chats/${encodeURIComponent(match.metadata.sessionId)}`}>Source conversation</a> : null}{typeof match.metadata.memoryType === "string" ? match.metadata.memoryType : "memory"} · relevance {Math.round(match.similarity * 100)}%</div></div>)}</div> : <div className="mt-4 rounded-xl border border-dashed border-white/[0.08] px-6 py-14 text-center text-xs text-neutral-500">No matching memories.</div>}</div></div>
}
