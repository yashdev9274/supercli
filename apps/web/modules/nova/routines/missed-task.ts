import prisma from "@super/db"

/** Missed slots never become an unbounded queue after provider/host recovery. */
export async function expireMissedRoutineTasks(now = new Date(), scope: { taskId?: string; routineRunId?: string } = {}) {
  const rows = await prisma.novaAgentRoutineRun.findMany({
    where: { ...(scope.routineRunId ? { id: scope.routineRunId } : {}), ...(scope.taskId ? { agentSession: { runs: { some: { id: scope.taskId } } } } : {}), deliveryId: { startsWith: "schedule:" }, OR: [{ status: "queued" }, { status: "dispatched", agentSession: { runs: { some: { status: "queued", attempt: 0 } } } }] },
    include: { routine: true, agentSession: { include: { runs: { orderBy: { createdAt: "asc" }, take: 1 } } } },
    orderBy: { createdAt: "asc" }, take: 100,
  })
  let cancelled = 0
  for (const row of rows) {
    const stale = row.routine.missedSchedulePolicy === "skip" && row.createdAt.getTime() < now.getTime() - 5 * 60_000
    const newer = stale ? null : await prisma.novaAgentRoutineRun.findFirst({ where: { routineId: row.routineId, deliveryId: { startsWith: "schedule:" }, OR: [{ createdAt: { gt: row.createdAt } }, { createdAt: row.createdAt, id: { gt: row.id } }] }, select: { id: true } })
    if (!stale && !newer) continue
    cancelled += await prisma.$transaction(async (tx) => {
      // Claims lock this routine too. An executing attempt is never superseded.
      await tx.$queryRaw`SELECT id FROM nova_agent_routine WHERE id = ${row.routineId} FOR UPDATE`
      const reason = stale ? "Missed schedule skipped before execution" : "Superseded by the latest scheduled slot before execution"
      const task = row.agentSession?.runs[0]
      if (row.status === "dispatched" && task) {
        const changed = await tx.agentRun.updateMany({ where: { id: task.id, status: "queued", attempt: 0 }, data: { status: "cancelled", cancellationAt: now, completedAt: now, waitingReason: reason, nextAction: null } })
        if (!changed.count) return 0
        await tx.agentSession.updateMany({ where: { id: task.agentSessionId, activeRunId: task.id }, data: { activeRunId: null } })
      }
      const changed = await tx.novaAgentRoutineRun.updateMany({ where: { id: row.id, status: row.status }, data: { status: "cancelled", cancellationAt: now, completedAt: now, reason } })
      return changed.count
    })
  }
  return cancelled
}
