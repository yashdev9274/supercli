import prisma from "@super/db"
import { WORK_MS } from "../sandbox/policy"

export const TURN_LEASE_MS = WORK_MS + 60_000
export const UNCERTAIN_TURN_MESSAGE = "The execution worker stopped without a confirmed result. Review the conversation and any external effects before continuing. This task will not replay automatically."

export async function reconcileTurnClaims(now = new Date(), scope: { sessionId?: string; agentId?: string; userId?: string } = {}): Promise<number> {
  const expired = {
    ...(scope.sessionId ? { agentSessionId: scope.sessionId } : {}),
    ...(scope.agentId || scope.userId ? { agentSession: { ...(scope.agentId ? { agentId: scope.agentId } : {}), ...(scope.userId ? { initiatorMembership: { userId: scope.userId, status: "active" } } : {}) } } : {}),
    status: { in: ["gathering_context", "planning", "executing", "delivering"] },
    policySnapshot: { path: ["mode"], equals: "web_engineer" },
    OR: [
      { executionLeaseExpiresAt: { lte: now } },
      { executionLeaseExpiresAt: null, updatedAt: { lte: new Date(now.getTime() - TURN_LEASE_MS) } },
    ],
  }
  // A worker may die between reserving a thread and claiming inference. These
  // queued runs have no external effects and must not strand activeRunId.
  const reservations = await prisma.agentRun.findMany({
    where: { ...expired, status: "queued", OR: [{ cancellationAt: { not: null } }, { updatedAt: { lte: new Date(now.getTime() - TURN_LEASE_MS) } }], executionLeaseExpiresAt: null },
    select: { id: true, agentSessionId: true, policySnapshot: true, cancellationAt: true, agentSession: { select: { activeRunId: true } } }, take: 100, orderBy: { createdAt: "asc" },
  })
  let released = 0
  for (const row of reservations) {
    if (row.agentSession?.activeRunId !== row.id && !row.cancellationAt) continue
    released += await prisma.$transaction(async (tx) => {
      const policy = row.policySnapshot
      const resumable = Boolean(policy && typeof policy === "object" && !Array.isArray(policy) && policy.deliveryRequest)
      const cancelled = Boolean(row.cancellationAt)
      const changed = await tx.agentRun.updateMany({ where: { id: row.id, status: "queued", executionLeaseExpiresAt: null, ...(cancelled ? { cancellationAt: { not: null } } : { cancellationAt: null, agentSession: { activeRunId: row.id } }) }, data: cancelled ? { status: "cancelled", completedAt: now } : resumable ? { updatedAt: now } : { status: "failed", completedAt: now } })
      if (!changed.count) return 0
      await tx.agentSession.updateMany({ where: { id: row.agentSessionId, activeRunId: row.id }, data: { activeRunId: null } })
      const sequence = await tx.agentSession.update({ where: { id: row.agentSessionId }, data: { nextSequence: { increment: 1 } }, select: { nextSequence: true } })
      await tx.agentActivity.create({ data: { agentSessionId: row.agentSessionId, runId: row.id, sequence: sequence.nextSequence - 1, type: resumable || cancelled ? "acknowledgement" : "error", status: cancelled ? "cancelled" : resumable ? "queued" : "failed", title: cancelled ? "Queued task cancelled" : resumable ? "Queued task ready to start" : "Task did not start", body: cancelled ? "Cancelled before execution. No task was replayed." : resumable ? "The worker stopped before execution. This saved task can be started from the agent’s Tasks list." : "The worker stopped before execution started. Submit a new request to continue." } })
      return changed.count
    })
  }
  const rows = await prisma.agentRun.findMany({ where: expired, select: { id: true, agentSessionId: true }, orderBy: { createdAt: "asc" }, take: 100 })
  let recovered = released
  for (const row of rows) {
    recovered += await prisma.$transaction(async (tx) => {
      const changed = await tx.agentRun.updateMany({ where: { ...expired, id: row.id }, data: {
        status: "uncertain", executionLeaseExpiresAt: null, version: { increment: 1 }, completedAt: now,
      } })
      if (changed.count) {
        const sequence = await tx.agentSession.update({ where: { id: row.agentSessionId }, data: { nextSequence: { increment: 1 } }, select: { nextSequence: true } })
        await tx.agentActivity.create({ data: {
          agentSessionId: row.agentSessionId, runId: row.id, sequence: sequence.nextSequence - 1,
          type: "error", status: "uncertain", title: "Review interrupted work", body: UNCERTAIN_TURN_MESSAGE,
        } })
      }
      // Preserve activeRunId as a hold until the owner reconciles the outcome.
      return changed.count
    })
  }
  return recovered
}

export async function resolveTurnClaim(userId: string, sessionId: string, runId: string) {
  return prisma.$transaction(async (tx) => {
    const changed = await tx.agentRun.updateMany({ where: {
      id: runId, agentSessionId: sessionId, status: "uncertain",
      agentSession: { activeRunId: runId, initiatorMembership: { userId, status: "active" }, organization: { memberships: { some: { userId, status: "active" } } } },
    }, data: { status: "interrupted", executionLeaseExpiresAt: null, version: { increment: 1 } } })
    if (changed.count !== 1) throw Object.assign(new Error("Uncertain run not found or already reviewed"), { statusCode: 409 })
    await tx.agentSession.updateMany({ where: { id: sessionId, activeRunId: runId }, data: { activeRunId: null } })
    await tx.novaAgentRoutineRun.updateMany({ where: { agentSessionId: sessionId, status: { in: ["dispatched", "uncertain"] }, routine: { ownerUserId: userId } }, data: { status: "reviewed", reason: "Outcome reviewed by the owner. This delivery will not be replayed.", completedAt: new Date() } })
    await tx.agentActivity.updateMany({ where: { runId, status: "uncertain", type: "error" }, data: {
      status: "reviewed", body: "The owner reviewed the interrupted execution. Do not repeat previous external actions without verifying their outcomes. Continue only from a new user request.",
    } })
    return { status: "reviewed" }
  })
}
