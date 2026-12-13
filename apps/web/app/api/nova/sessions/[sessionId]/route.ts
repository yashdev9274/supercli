import { reconcileTurnClaims } from "@/modules/nova/sessions/recovery"
import { auth } from "@super/auth/server"
import { headers } from "next/headers"
import { NextResponse } from "next/server"
import { z } from "zod"

import {
  deleteAgentSession,
  getAgentSession,
  renameAgentSession,
} from "@/modules/nova/sessions/service"

const updateSessionSchema = z.object({
  title: z.string().trim().min(1).max(200),
})

async function currentUserId() {
  const session = await auth.api.getSession({ headers: await headers() })
  return session?.user?.id ?? null
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const userId = await currentUserId()
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const { sessionId } = await context.params
    let session = await getAgentSession(userId, sessionId)
    if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 })
    if (session.activeRunId && await reconcileTurnClaims(new Date(), { sessionId, userId })) session = await getAgentSession(userId, sessionId)
    return NextResponse.json({ session }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[api/nova/sessions/:sessionId]", error)
    return NextResponse.json({ error: "Failed to load Nova session" }, { status: 500 })
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const userId = await currentUserId()
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const parsed = updateSessionSchema.safeParse(await request.json().catch(() => ({})))
    if (!parsed.success) return NextResponse.json({ error: "Invalid session update" }, { status: 400 })
    const { sessionId } = await context.params
    const session = await renameAgentSession(userId, sessionId, parsed.data.title)
    if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 })
    return NextResponse.json({ session })
  } catch (error) {
    console.error("[api/nova/sessions/:sessionId] PATCH", error)
    return NextResponse.json({ error: "Failed to update Nova session" }, { status: 500 })
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const userId = await currentUserId()
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const { sessionId } = await context.params
    const result = await deleteAgentSession(userId, sessionId)
    if (result === "missing") return NextResponse.json({ error: "Session not found" }, { status: 404 })
    if (result === "running") return NextResponse.json({ error: "Stop the running turn before deleting this thread" }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("[api/nova/sessions/:sessionId] DELETE", error)
    return NextResponse.json({ error: "Failed to delete Nova session" }, { status: 500 })
  }
}
