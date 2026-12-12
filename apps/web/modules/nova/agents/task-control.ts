import prisma from "@super/db"
import { getAgent, agentError } from "./service"

export async function cancelAgentTask(userId: string, agentId: string, taskId: string, source: "chat" | "routine") {
  await getAgent(userId, agentId)
  return prisma.$transaction(async (tx) => {
    const owned = source === "chat"
      ? { id: taskId, agentSession: { agentId, initiatorMembership: { userId, status: "active" } } }
      : { id: taskId, routine: { agentId, ownerUserId: userId } }
    const run = source === "chat"
      ? await tx.agentRun.findFirst({ where: owned, select: { status: true, agentSessionId: true } })
      : await tx.novaAgentRoutineRun.findFirst({ where: owned, select: { status: true, agentSessionId: true } })
    if (!run) throw agentError("Task not found", 404)
    if (run.status === "uncertain") throw agentError("Review the uncertain outcome before releasing this task", 409)
    if (["completed", "failed", "cancelled", "interrupted", "reviewed"].includes(run.status)) return { status: run.status }
    const now = new Date()
    if (source === "chat" && run.status === "awaiting_input") {
      const uncertain = await tx.toolInvocation.count({ where: { runId: taskId, status: "executing" } }) > 0
      const changed = await tx.agentRun.updateMany({ where: { ...owned, status: "awaiting_input" }, data: { status: uncertain ? "uncertain" : "cancelled", cancellationAt: now, completedAt: now, executionLeaseExpiresAt: null, version: { increment: 1 } } })
      if (!changed.count) throw agentError("Task changed while cancelling; refresh its state", 409)
      await tx.toolInvocation.updateMany({ where: { runId: taskId, status: { in: ["pending", "approved", "awaiting_input"] } }, data: { status: "cancelled", completedAt: now } })
      await tx.approvalRequest.updateMany({ where: { runId: taskId, status: "pending" }, data: { status: "cancelled" } })
      await tx.agentActivity.updateMany({ where: { runId: taskId, type: "harness_interaction", status: "pending" }, data: { status: "cancelled" } })
      if (run.agentSessionId) {
        if (!uncertain) await tx.agentSession.updateMany({ where: { id: run.agentSessionId, activeRunId: taskId }, data: { activeRunId: null } })
        const sequence = await tx.agentSession.update({ where: { id: run.agentSessionId }, data: { nextSequence: { increment: 1 } }, select: { nextSequence: true } })
        await tx.agentActivity.create({ data: { agentSessionId: run.agentSessionId, runId: taskId, sequence: sequence.nextSequence - 1, type: uncertain ? "error" : "acknowledgement", status: uncertain ? "uncertain" : "cancelled", title: uncertain ? "Review interrupted work" : "Waiting task cancelled", body: uncertain ? "An earlier tool effect is still unconfirmed. Review its outcome before releasing this conversation." : "Cancelled while waiting for input. Pending actions will not execute." } })
      }
      return { status: uncertain ? "uncertain" : "cancelled" }
    }
    const queued = run.status === "queued"
    const changed = source === "chat"
      ? await tx.agentRun.updateMany({ where: { ...owned, status: run.status, cancellationAt: null }, data: { cancellationAt: now, ...(queued ? { status: "cancelled", completedAt: now } : {}) } })
      : await tx.novaAgentRoutineRun.updateMany({ where: { ...owned, status: run.status, cancellationAt: null }, data: { cancellationAt: now, reason: queued ? "Cancelled before execution" : "Cancellation requested; waiting for the worker to stop", ...(queued ? { status: "cancelled", completedAt: now } : {}) } })
    if (source === "chat" && queued && changed.count && run.agentSessionId) await tx.agentSession.updateMany({ where: { id: run.agentSessionId, activeRunId: taskId }, data: { activeRunId: null } })
    return { status: queued && changed.count ? "cancelled" : "cancellation_requested" }
  })
}
