import { NextResponse } from "next/server"

import { agentFailure, agentUser } from "@/modules/nova/agents/http"
import { agentMemoryHealth } from "@/modules/nova/agent-memory/service"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = await agentUser()
    const { id } = await context.params
    return NextResponse.json({ health: await agentMemoryHealth(userId, id) }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return agentFailure(error)
  }
}
