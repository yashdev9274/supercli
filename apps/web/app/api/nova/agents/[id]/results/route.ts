import { z } from "zod"
import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { listAgentOutputs, readAgentOutput } from "@/modules/nova/agents/background/outputs"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = await agentUser()
    const { id } = await context.params
    return Response.json({ results: await listAgentOutputs(userId, id) }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) { return agentFailure(error) }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Invalid origin" }, { status: 403 })
  try {
    const userId = await agentUser()
    const { id } = await context.params
    const input = z.object({ outputId: z.string().min(1).max(128) }).strict().parse(await agentBody(request))
    await readAgentOutput(userId, id, input.outputId)
    return Response.json({ read: true })
  } catch (error) { return agentFailure(error) }
}
