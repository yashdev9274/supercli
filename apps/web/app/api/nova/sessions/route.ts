import { auth } from "@super/auth/server"
import { headers } from "next/headers"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { createAgentSession, listAgentSessions } from "@/modules/nova/sessions/service"

const createSessionSchema = z.object({
  clientRequestId: z.string().uuid().optional(),
  handoff: z.object({ sourceSessionId: z.string().min(1).max(64), reviewed: z.literal(true) }).strict().optional(),
  objective: z.string().trim().min(1).max(20_000),
  mode: z.string().trim().min(1).max(64).optional(),
  surface: z.enum(["web", "desktop"]).optional(),
  localProjectId: z.string().trim().min(1).max(64).optional().nullable(),
  githubBranch: z.string().min(1).max(255).optional(),
  parentSessionId: z.string().trim().min(1).max(64).optional(),
  agentId: z.string().trim().min(1).max(64).optional().nullable(),
})

async function currentUserId() {
  const session = await auth.api.getSession({ headers: await headers() })
  return session?.user?.id ?? null
}

export async function GET(request: NextRequest) {
  try {
    const userId = await currentUserId()
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const parentSessionId = request.nextUrl.searchParams.get("parentSessionId")
    const agentId = request.nextUrl.searchParams.get("agentId")
    if (parentSessionId && parentSessionId.length > 64) return NextResponse.json({ error: "Invalid parent thread" }, { status: 400 })
    if (agentId && agentId.length > 64) return NextResponse.json({ error: "Invalid agent" }, { status: 400 })
    return NextResponse.json({ sessions: await listAgentSessions(userId, parentSessionId, agentId) })
  } catch (error) {
    console.error("[api/nova/sessions]", error)
    return NextResponse.json({ error: "Failed to load Nova sessions" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await currentUserId()
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const parsed = createSessionSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid session", issues: parsed.error.issues }, { status: 400 })
    }
    const session = await createAgentSession({
      userId,
      clientRequestId: parsed.data.clientRequestId,
      handoff: parsed.data.handoff,
      objective: parsed.data.objective,
      mode: parsed.data.mode,
      surface: parsed.data.surface ?? "web",
      localProjectId: parsed.data.localProjectId,
      githubBranch: parsed.data.githubBranch,
      parentSessionId: parsed.data.parentSessionId,
      agentId: parsed.data.agentId,
    })
    return NextResponse.json({ session }, { status: 201 })
  } catch (error) {
    const status = error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 400
    return NextResponse.json({ error: status === 409 || status === 410 ? (error as Error).message : "Could not create session. Check project, branch, agent ownership and handoff access." }, { status })
  }
}
