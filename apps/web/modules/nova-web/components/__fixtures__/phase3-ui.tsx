import { useState } from "react"
import { createRoot } from "react-dom/client"
import { AgentTasks } from "../agent-tasks"
import { AgentHostPicker } from "../agent-host-picker"
import { TimelineItem } from "../timeline"
import type { ExecutionHost } from "../../../nova/agents/host-contract"

function Fixture() {
  const [host, setHost] = useState<ExecutionHost>({ kind: "desktop", deviceId: "mac-1" })
  const [opened, setOpened] = useState("")
  return <main>
    <AgentHostPicker userId="alice" value={host} onChange={setHost} />
    <output data-testid="host">{JSON.stringify(host)}</output>
    <AgentTasks agentId="agent" onOpen={setOpened} />
    <output data-testid="opened">{opened}</output>
    <TimelineItem entry={{ kind: "activity", id: "uncertainty", sessionId: "thread", runId: "interrupted-run", sequence: 5, type: "error", status: "uncertain", data: null, title: "Review interrupted work", body: "The worker stopped without a confirmed result.", createdAt: new Date().toISOString() }} />
  </main>
}

createRoot(document.getElementById("root")!).render(<Fixture />)
