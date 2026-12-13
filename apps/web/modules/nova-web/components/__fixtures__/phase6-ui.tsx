import { useState } from "react"
import { createRoot } from "react-dom/client"
import { AgentFacts } from "../agent-facts"
import { AgentMemoryJobs } from "../agent-memory-jobs"
import { MemoryHealthStatus } from "../agent-memory-health"
import { AgentSkills } from "../agent-skills"

function Fixture() {
  const [revision, setRevision] = useState(0)
  return <main><MemoryHealthStatus health={{ configured: false, storage: "hosted", indexed: 0, queued: 1, failed: 1, workerEnabled: false }} /><AgentFacts key={revision} agentId="agent" /><AgentMemoryJobs agentId="agent" onFactsChanged={() => setRevision((value) => value + 1)} /><AgentSkills agentId="agent" /></main>
}
createRoot(document.getElementById("root")!).render(<Fixture />)
