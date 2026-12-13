import { z } from "zod"
import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { cancelAgentTask } from "@/modules/nova/agents/task-control"

export async function POST(request: Request, context: { params: Promise<{ id: string; taskId: string }> }) {
  try {
    const userId = await agentUser()
    const { id, taskId } = await context.params
    const { source } = z.object({ source: z.enum(["chat", "routine"]) }).strict().parse(await agentBody(request))
    return Response.json(await cancelAgentTask(userId, id, taskId, source), { headers: { "Cache-Control": "no-store" } })
  } catch (error) { return agentFailure(error) }
}
