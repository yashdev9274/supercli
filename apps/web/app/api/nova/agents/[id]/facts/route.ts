import { NextResponse } from "next/server"
import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { listAgentFacts, saveAgentFact } from "@/modules/nova/agent-memory/facts"

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    return NextResponse.json({ storage: "Nova database", facts: await listAgentFacts(await agentUser(), id) }, { headers: { "Cache-Control": "no-store", ...(new URL(request.url).searchParams.has("export") ? { "Content-Disposition": 'attachment; filename="agent-memory.json"' } : {}) } })
  } catch (error) { return agentFailure(error) }
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    return NextResponse.json({ fact: await saveAgentFact(await agentUser(), id, await agentBody(request)) }, { status: 201 })
  } catch (error) { return agentFailure(error) }
}
