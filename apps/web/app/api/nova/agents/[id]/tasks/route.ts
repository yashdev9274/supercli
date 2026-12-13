import { agentFailure, agentUser } from "@/modules/nova/agents/http"
import { listAgentTasks } from "@/modules/nova/agents/tasks"
import { backgroundAgentsEnabled } from "@/modules/nova/agents/background/policy"
import { listAgentOutputs } from "@/modules/nova/agents/background/outputs"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = await agentUser()
    const { id } = await context.params
    const tasks = await listAgentTasks(userId, id)
    const backgroundEnabled = backgroundAgentsEnabled()
    return Response.json({ tasks, backgroundEnabled, results: backgroundEnabled ? await listAgentOutputs(userId, id) : [] }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) { return agentFailure(error) }
}
