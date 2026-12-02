import prisma from "@super/db"
import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { createDesktopCancellationHandlers } from "@/modules/nova/sessions/desktop-cancellation"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const owned = (userId: string, sessionId: string, runId: string) => ({
  id: runId,
  agentSessionId: sessionId,
  agentSession: { initiatorMembership: { userId, status: "active" }, organization: { memberships: { some: { userId, status: "active" } } } },
})

const handlers = createDesktopCancellationHandlers({
  getUser: getDesktopReviewUser,
  repository: {
    findRun: (userId, sessionId, runId) => prisma.agentRun.findFirst({ where: owned(userId, sessionId, runId), select: { id: true, status: true, cancellationAt: true } }),
    requestCancellation: async (userId, sessionId, runId) => (await prisma.agentRun.updateMany({
      where: { ...owned(userId, sessionId, runId), cancellationAt: null, status: { notIn: ["completed", "cancelled", "failed"] } },
      data: { cancellationAt: new Date(), cancellationReason: "Requested from Nova Desktop", version: { increment: 1 } },
    })).count,
  },
})

export const GET = handlers.GET
export const POST = handlers.POST
