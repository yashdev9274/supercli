import { auth } from "@super/auth/server"
import { headers } from "next/headers"
import { NextResponse } from "next/server"

import { regenerateAgentSessionTitle } from "@/modules/nova/sessions/service"

export async function POST(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const authSession = await auth.api.getSession({ headers: await headers() })
    if (!authSession?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const { sessionId } = await context.params
    const result = await regenerateAgentSessionTitle(authSession.user.id, sessionId)
    if (!result) return NextResponse.json({ error: "Session not found" }, { status: 404 })
    return NextResponse.json(result)
  } catch (error) {
    console.error("[api/nova/sessions/:sessionId/title]", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to regenerate title" }, { status: 502 })
  }
}
