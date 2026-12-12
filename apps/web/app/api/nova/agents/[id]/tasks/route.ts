import { agentFailure, agentUser } from "@/modules/nova/agents/http"
import { listAgentTasks } from "@/modules/nova/agents/tasks"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = await agentUser()
    const { id } = await context.params
    return Response.json({ tasks: await listAgentTasks(userId, id) }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) { return agentFailure(error) }
}
