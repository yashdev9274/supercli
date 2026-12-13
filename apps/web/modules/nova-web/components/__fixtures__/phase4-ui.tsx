import { NOVA_CONTRACT_VERSION } from "@super/nova"
import { ThreadView } from "../thread"
import type { SessionDetail } from "../../types"
import type { NovaAgentMode } from "../../models"
import { useState } from "react"
import { createRoot } from "react-dom/client"
import { AgentFacts } from "../agent-facts"
import { AgentCapabilitySettings } from "../agent-capability-settings"
import { AgentHandoff } from "../agent-handoff"
import { DEFAULT_AGENT_CAPABILITIES } from "../../../nova/agents/capabilities"

function Fixture() {
  const [mode, setMode] = useState<NovaAgentMode>("agent")
  const [draft, setDraft] = useState("")
  const session: SessionDetail = { contractVersion: NOVA_CONTRACT_VERSION, id: "bot-thread", agentId: "agent", objective: "Bot conversation", mode: "agent", status: "active", activeRunId: null, latestSequence: 0, surfaces: [], updatedAt: new Date().toISOString(), runs: [] }
  const noop = () => {}
  const [permissions, setPermissions] = useState(DEFAULT_AGENT_CAPABILITIES)
  const [opened, setOpened] = useState("")
  return <main><section data-testid="bot-thread"><ThreadView botAgent agentName="Researcher" projectLocked session={session} timeline={[]} approvals={[]} draft={draft} onDraftChange={setDraft} references={[]} onReferencesChange={noop} localFiles={[{ id: "file", kind: "text", name: "notes.txt", mediaType: "text/plain", size: 5, text: "Notes" }]} onLocalFilesChange={noop} streamingText="" streamingUpdates={[]} streamingToolStarted={false} streamPhase={null} workingSteps={[]} streaming={false} workingSince={null} loading={false} decidingApprovalId={null} detailsOpen={false} model="deepseek-v4-flash" provider="supercode" effort="high" mode={mode} onModeChange={setMode} onModelChange={noop} onEffortChange={noop} onSubmit={noop} onRefresh={noop} onToggleDetails={noop} onDecision={noop} /></section><AgentCapabilitySettings value={permissions} onChange={setPermissions} /><output data-testid="permissions">{JSON.stringify(permissions)}</output><AgentFacts agentId="agent" /><AgentHandoff sourceSessionId="source" userId="alice" onCreated={(session) => setOpened(session.id)} /><output data-testid="opened">{opened}</output></main>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
