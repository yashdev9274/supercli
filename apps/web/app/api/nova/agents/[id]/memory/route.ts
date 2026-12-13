import { NextResponse } from "next/server"

import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { rememberAgentMemory, searchAgentMemory } from "@/modules/nova/agent-memory/service"
import { memoryJobInput } from "@/modules/nova/agent-memory/jobs"

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    const query = new URL(request.url).searchParams.get("q") ?? ""
    return NextResponse.json({ memories: await searchAgentMemory({ userId: await agentUser(), agentId: id, query }) })
  } catch (error) {
    return agentFailure(error)
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    const body = memoryJobInput.omit({ userId: true, agentId: true }).extend({ memoryType: memoryJobInput.shape.memoryType.default("conversation"), source: memoryJobInput.shape.source.default("user") }).parse(await agentBody(request))
    const job = await rememberAgentMemory({ ...body, userId: await agentUser(), agentId: id })
    return NextResponse.json({ ...job, storage: "Nova database job; hosted indexing is pending" }, { status: 202 })
  } catch (error) {
    return agentFailure(error)
  }
}
