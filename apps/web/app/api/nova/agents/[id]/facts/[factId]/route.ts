import { NextResponse } from "next/server"
import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { deleteAgentFact, updateAgentFact } from "@/modules/nova/agent-memory/facts"

export async function PATCH(request: Request, context: { params: Promise<{ id: string; factId: string }> }) {
  try {
    const { id, factId } = await context.params
    return NextResponse.json({ fact: await updateAgentFact(await agentUser(), id, factId, await agentBody(request)) })
  } catch (error) { return agentFailure(error) }
}
export async function DELETE(_request: Request, context: { params: Promise<{ id: string; factId: string }> }) {
  try {
    const { id, factId } = await context.params
    await deleteAgentFact(await agentUser(), id, factId)
    return NextResponse.json({ deleted: true })
  } catch (error) { return agentFailure(error) }
}
