import { agentFailure, agentUser } from "@/modules/nova/agents/http"
import { getAgent } from "@/modules/nova/agents/service"
import { agentCapabilityMatrix } from "@/modules/nova/agents/capability-matrix"
import { backgroundAgentsEnabled } from "@/modules/nova/agents/background/policy"
import { agentSkillsEnabled } from "@/modules/nova/agent-skills/contracts"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    const agent = await getAgent(await agentUser(), id)
    return Response.json({ provider: agent.provider || "supercode", capabilities: agentCapabilityMatrix(agent, { background: backgroundAgentsEnabled(), skills: agentSkillsEnabled(), discovery: process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED === "1" }), note: "Capability support does not establish provider connectivity, model vision support or host availability." }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) { return agentFailure(error) }
}
