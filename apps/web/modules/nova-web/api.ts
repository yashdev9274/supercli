import type {
  AgentSessionSummary,
  ApprovalRequest,
  NovaAgent,
  ConnectorStatus,
  SessionDetail,
  SyncCursor,
  TimelineActivity,
  TimelineMessage,
} from "@/modules/nova-web/types"
import type { LocalAttachment } from "@/modules/nova/attachments/contracts"
import type { NovaReference } from "@/modules/nova/references/contracts"
import type { NovaEffort } from "@/modules/nova-web/models"
import type { MachineSize } from "@/modules/nova/sandbox/machine-sizes"
import type { WorktreeContext } from "@/modules/nova/local-projects/worktree-context"
import { submitEveTurn } from "./eve-client"

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(
      typeof payload === "object" && payload && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "Request failed",
    )
  }
  return payload as T
}

export type LocalWorktreeBinding = { workspaceId: string; projectId: string; sourceRef: string; baseSha: string; mode: "current" | "worktree" }

export function getLocalWorktreeBinding(sessionId: string) {
  return requestJson<{ binding: LocalWorktreeBinding | null }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/worktree`)
}

export function bindLocalWorktree(sessionId: string, binding: LocalWorktreeBinding) {
  return requestJson<{ binding: LocalWorktreeBinding }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/worktree`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ binding }) })
}

export function listSessions(parentSessionId?: string, agentId?: string) {
  const params = new URLSearchParams()
  if (parentSessionId) params.set("parentSessionId", parentSessionId)
  if (agentId) params.set("agentId", agentId)
  const query = params.toString()
  return requestJson<{ sessions: AgentSessionSummary[] }>(`/api/nova/sessions${query ? `?${query}` : ""}`)
}

export function listAgents() {
  return requestJson<{ agents: NovaAgent[] }>("/api/nova/agents")
}

export function getAgent(id: string) {
  return requestJson<{ agent: NovaAgent }>(`/api/nova/agents/${encodeURIComponent(id)}`)
}

export type AgentMemoryMatch = {
  id: string
  content: string
  metadata: Record<string, unknown>
  similarity: number
}

export function searchAgentMemory(agentId: string, query: string, signal?: AbortSignal) {
  return requestJson<{ memories: AgentMemoryMatch[] }>(`/api/nova/agents/${encodeURIComponent(agentId)}/memory?q=${encodeURIComponent(query)}`, { signal, cache: "no-store" })
}

export function deleteAgentMemory(agentId: string, memoryId: string) {
  return requestJson<void>(`/api/nova/agents/${encodeURIComponent(agentId)}/memory/${encodeURIComponent(memoryId)}`, { method: "DELETE" })
}

export function updateAgent(id: string, input: Partial<{ capabilities: import("../nova/agents/capabilities").AgentCapabilities; executionHost: import("../nova/agents/host-contract").ExecutionHost; name: string; description: string; instructions: string; provider: string; model: string; effort: NovaEffort; avatarType: string; avatarColor: string; status: "active" | "archived" }>) {
  return requestJson<{ agent: NovaAgent }>(`/api/nova/agents/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
}


export type AgentRoutine = {
  missedSchedulePolicy?: "skip" | "run_once"
  id: string; agentId: string; name: string; instructions: string; scheduleType: "daily" | "weekly"; dayOfWeek: number | null; hour: number; minute: number; timezone: string; requiresCalendar: boolean; separateThread: boolean; status: "active" | "paused"; createdAt: string; updatedAt: string; lastRunAt: string | null; runs: Array<{ id: string; status: string; reason: string | null; createdAt: string; completedAt: string | null }>;
}
export function listAgentRoutines(agentId: string) { return requestJson<{ routines: AgentRoutine[]; backgroundEnabled?: boolean }>(`/api/nova/agents/${encodeURIComponent(agentId)}/routines`) }
export function createAgentRoutine(agentId: string, input: Omit<AgentRoutine, "id" | "agentId" | "createdAt" | "updatedAt" | "lastRunAt" | "runs">) { return requestJson<{ routine: AgentRoutine }>(`/api/nova/agents/${encodeURIComponent(agentId)}/routines`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }) }
export function updateAgentRoutine(agentId: string, routineId: string, input: Partial<Omit<AgentRoutine, "id" | "agentId" | "createdAt" | "updatedAt" | "lastRunAt" | "runs">>) { return requestJson<{ routine: AgentRoutine }>(`/api/nova/agents/${encodeURIComponent(agentId)}/routines/${encodeURIComponent(routineId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }) }
export function resolveAgentRoutineRun(agentId: string, routineId: string, runId: string) { return requestJson<{ status: "reviewed" }>(`/api/nova/agents/${encodeURIComponent(agentId)}/routines/${encodeURIComponent(routineId)}/runs/${encodeURIComponent(runId)}/resolve`, { method: "POST" }) }
export function deleteAgentRoutine(agentId: string, routineId: string) { return requestJson<void>(`/api/nova/agents/${encodeURIComponent(agentId)}/routines/${encodeURIComponent(routineId)}`, { method: "DELETE" }) }

export function deleteAgent(id: string) {
  return requestJson<void>(`/api/nova/agents/${encodeURIComponent(id)}`, { method: "DELETE" })
}

export function createAgent(input: {
  clientRequestId?: string
  name: string
  description?: string
  instructions: string
  provider?: string
  model?: string
  effort?: NovaEffort
  avatarType?: string
  avatarColor?: string
}) {
  return requestJson<{ agent: NovaAgent }>("/api/nova/agents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
}

export function createSession(
  objective: string,
  options?: { clientRequestId?: string; handoff?: { sourceSessionId: string; reviewed: true }; localProjectId?: string | null; mode?: "agent" | "plan" | "chat"; parentSessionId?: string; agentId?: string; githubBranch?: string },
) {
  return requestJson<{ session: AgentSessionSummary }>("/api/nova/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      objective,
      clientRequestId: options?.clientRequestId,
      handoff: options?.handoff,
      mode: options?.mode ?? "agent",
      surface: "web",
      localProjectId: options?.localProjectId ?? undefined,
      parentSessionId: options?.parentSessionId,
      agentId: options?.agentId,
      githubBranch: options?.githubBranch,
    }),
  })
}

export function listGithubProjectBranches(projectId: string, signal?: AbortSignal) {
  return requestJson<{
    branches: Array<{ name: string; sha: string; isDefault: boolean }>
    defaultBranch: string
    truncated: boolean
  }>(`/api/nova/local-projects/${encodeURIComponent(projectId)}/branches`, { signal, cache: "no-store" })
}

export function listGithubSourceFiles(sessionId: string, signal?: AbortSignal) {
  return requestJson<{ paths: string[]; truncated: boolean }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/source-file`, { signal, cache: "no-store" })
}

export function readGithubSourceFile(sessionId: string, path: string) {
  return requestJson<{ path: string; text: string }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/source-file?path=${encodeURIComponent(path)}`, { cache: "no-store" })
}

export type LocalProjectDto = {
  id: string
  displayName: string
  rootName: string
  fileCount: number
  truncated: boolean
  repositoryFullName: string | null
  status: string
  lastUsedAt: string | null
  updatedAt: string
  paths?: string[]
}

export function listLocalProjects() {
  return requestJson<{ projects: LocalProjectDto[] }>("/api/nova/local-projects")
}

export function createLocalProject(input: {
  displayName: string
  rootName: string
  paths: string[]
  truncated?: boolean
  repositoryFullName?: string | null
}) {
  return requestJson<{ project: LocalProjectDto }>("/api/nova/local-projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
}

export function createLocalProjectFromGithub(fullName: string) {
  return requestJson<{ project: LocalProjectDto }>("/api/nova/local-projects/from-github", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName }),
  })
}

export type ConnectedRepoOption = {
  owner: string
  name: string
  fullName: string
}

export function updateLocalProject(
  projectId: string,
  input: {
    displayName?: string
    paths?: string[]
    truncated?: boolean
    repositoryFullName?: string | null
    status?: "active" | "archived"
  },
) {
  return requestJson<{ project: LocalProjectDto }>(`/api/nova/local-projects/${projectId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
}

export function bindSessionLocalProject(sessionId: string, projectId: string | null) {
  return requestJson<{ sessionId: string; localProjectId: string | null; project: LocalProjectDto | null }>(
    `/api/nova/sessions/${sessionId}/local-project`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId }),
    },
  )
}

export function getSession(sessionId: string) {
  return requestJson<{ session: SessionDetail }>(`/api/nova/sessions/${sessionId}`)
}

export function renameSession(sessionId: string, title: string) {
  return requestJson<{ session: SessionDetail }>(`/api/nova/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  })
}

export function deleteSession(sessionId: string) {
  return requestJson<{ ok: boolean }>(`/api/nova/sessions/${sessionId}`, { method: "DELETE" })
}

export function regenerateSessionTitle(sessionId: string) {
  return requestJson<{ title: string; session: SessionDetail }>(`/api/nova/sessions/${sessionId}/title`, { method: "POST" })
}

export function forkSession(source: { objective: string; mode?: string; parentSessionId?: string | null; localProjectId?: string | null; agentId?: string | null }) {
  return createSession(source.objective.slice(0, 20_000), {
    mode: source.mode === "plan" || source.mode === "chat" ? source.mode : "agent",
    // Side threads inherit project/agent/GitHub source from the parent server-side.
    parentSessionId: source.parentSessionId ?? undefined,
    localProjectId: source.parentSessionId ? undefined : source.localProjectId ?? undefined,
    agentId: source.parentSessionId ? undefined : source.agentId ?? undefined,
  })
}

export function syncSession(sessionId: string, after: number, limit = 200) {
  return requestJson<SyncCursor>(
    `/api/nova/sessions/${sessionId}/sync?after=${Math.max(0, after)}&limit=${limit}`,
  )
}

export function listApprovals() {
  return requestJson<{ approvals: ApprovalRequest[] } | { contractVersion: string; approvals: ApprovalRequest[] }>(
    "/api/nova/approvals",
  )
}

export function listConnectors() {
  return requestJson<{ connectors: ConnectorStatus[] }>("/api/nova/connectors")
}

export function decideApproval(approval: ApprovalRequest, decision: "approved" | "denied") {
  return requestJson(`/api/nova/approvals/${approval.id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      decision,
      sessionId: approval.sessionId,
      runId: approval.runId,
      toolInvocationId: approval.toolInvocationId,
      capability: approval.capability,
      normalizedArgsHash: approval.normalizedArgsHash,
    }),
  })
}

export type FileProposalDto = {
  path: string
  content: string
  language?: string
}

export type TurnEvent =
  | { type: "status"; phase: string; message: string; runId?: string; model?: string }
  | {
      type: "user_message"
      message: Omit<TimelineMessage, "kind">
      runId: string
      latestSequence: number
    }
  | { type: "text"; content: string }
  | { type: "reasoning"; content: string }
  | { type: "activity"; activity: Omit<TimelineActivity, "kind"> }
  | { type: "file_proposals"; proposals: FileProposalDto[]; runId?: string }
  | { type: "error"; message: string }
  | { type: "finish"; reason: string; runId?: string; latestSequence?: number; model?: string }

export function decideHarnessInteraction(sessionId: string, input: {
  runId: string
  invocationId: string
  hash: string
  decision: "approve" | "deny" | "answer"
  answers?: string[]
}) {
  return requestJson<{ runId: string; status: string }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/interactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
}

export async function* streamTurn(
  sessionId: string,
  content: string,
  options?: {
    clientMessageId?: string
    model?: string
    provider?: string
    effort?: NovaEffort
    machineSize?: MachineSize
    mode?: "agent" | "plan" | "chat"
    references?: NovaReference[]
    localAttachments?: LocalAttachment[]
    deliveryRunId?: string
    resumeRunId?: string
    executionRuntime?: "legacy" | "eve"
    observationSignal?: AbortSignal
    localWorktree?: WorktreeContext
    computerUse?: boolean
    computerDeviceId?: string
  },
): AsyncGenerator<TurnEvent> {
  if (options?.executionRuntime === "eve") {
    yield* submitEveTurn(sessionId, { content, ...options })
    return
  }
  const response = await fetch(`/api/nova/sessions/${sessionId}/turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content,
      clientMessageId: options?.clientMessageId,
      model: options?.model,
      provider: options?.provider,
      effort: options?.effort,
      machineSize: options?.machineSize,
      localWorktree: options?.localWorktree,
      computerUse: options?.computerUse,
      computerDeviceId: options?.computerDeviceId,
      mode: options?.mode,
      // Local workspace ids are attached as localAttachments client-side; never send them as GitHub refs.
      references: options?.references
        ?.filter((reference) => !reference.id.startsWith("local:"))
        .map(({ kind, id }) => ({ kind, id })),
      localAttachments: options?.localAttachments?.map((file) => ({
        id: file.id,
        kind: file.kind,
        name: file.name,
        mediaType: file.mediaType,
        size: file.size,
        text: file.text,
        dataBase64: file.dataBase64,
      })),
      resumeRunId: options?.resumeRunId,
      deliveryRunId: options?.deliveryRunId,
    }),
  })
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(
      typeof payload === "object" && payload && "error" in payload && typeof payload.error === "string"
        ? payload.error
        : "Turn failed",
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      yield JSON.parse(trimmed) as TurnEvent
    }
  }

  const tail = buffer.trim()
  if (tail) yield JSON.parse(tail) as TurnEvent
}

export function getAgentMemoryHealth(agentId: string, signal?: AbortSignal) {
  return requestJson<{ health: import("../nova/agent-memory/health").AgentMemoryHealth }>(`/api/nova/agents/${encodeURIComponent(agentId)}/memory/status`, { cache: "no-store", signal })
}

export function beginLocalTurn(sessionId: string, input: { content: string; clientMessageId: string; model: string; mode: "chat" | "plan"; workspaceId?: string }) {
  return requestJson<Awaited<ReturnType<typeof import("../nova/sessions/local-turn").startLocalTurn>>>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/local-turn`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })
}
export function endLocalTurn(sessionId: string, input: { runId: string; token: string; body: string; completed: boolean }) {
  return requestJson<{ activity: TimelineActivity }>(`/api/nova/sessions/${encodeURIComponent(sessionId)}/local-turn`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) })
}
