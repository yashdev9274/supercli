import prisma, { type Prisma } from "@super/db"

export const ROUTINE_TIMEOUT_MS = 240_000
// A fixed lease bounds the whole attempt, including setup. It deliberately
// exceeds the inference deadline so normal timeout closeout can finish first.
export const ROUTINE_LEASE_MS = ROUTINE_TIMEOUT_MS + 60_000
export const UNCERTAIN_ROUTINE_REASON = "Execution stopped without a confirmed result. Review the conversation and any external effects before starting new work; this delivery will not run again automatically."

export class RoutineLeaseLost extends Error {
  constructor() { super("Routine execution lease expired or changed") }
}

export function routineClaimWhere(runId: string, claimToken: string, now = new Date()) {
  return { id: runId, status: "running", claimToken, leaseExpiresAt: { gt: now } }
}

export async function claimRoutineRun(runId: string, claimToken: string, startedAt: Date) {
  return prisma.$transaction(async (tx) => {
    // Serialize all deliveries for this routine, even across workers that do
    // not share the Inngest concurrency limiter.
    await tx.$queryRaw`SELECT routine.id FROM nova_agent_routine AS routine JOIN nova_agent_routine_run AS run ON run."routineId" = routine.id JOIN nova_agent AS agent ON agent.id = routine."agentId" WHERE run.id = ${runId} FOR UPDATE OF agent, routine`
    const claimed = await tx.novaAgentRoutineRun.updateMany({
      where: { id: runId, status: "queued", cancellationAt: null, routine: { runs: { none: { status: { in: ["running", "uncertain"] } } }, agent: { sessions: { none: { activeRunId: { not: null } } }, routines: { none: { runs: { some: { status: { in: ["running", "uncertain"] } } } } } } } },
      data: { status: "running", attempt: { increment: 1 }, claimToken, startedAt, leaseExpiresAt: new Date(startedAt.getTime() + ROUTINE_LEASE_MS), reason: null },
    })
    if (claimed.count === 1) return "claimed" as const
    const held = await tx.novaAgentRoutineRun.updateMany({ where: { id: runId, status: "queued" }, data: { reason: "Waiting for the previous delivery to finish or its uncertain outcome to be reviewed." } })
    return held.count ? "waiting" as const : "replayed" as const
  })
}

export async function assertRoutineClaim(tx: Prisma.TransactionClient, runId: string, claimToken: string) {
  const result = await tx.novaAgentRoutineRun.updateMany({
    where: routineClaimWhere(runId, claimToken),
    data: { claimToken },
  })
  if (result.count !== 1) throw new RoutineLeaseLost()
}

export async function reconcileRoutineClaims(now = new Date(), scope: { agentId?: string; userId?: string } = {}): Promise<number> {
  // Null leases are legacy running claims from before this migration. Give
  // those claims a full lease window before declaring their outcome unknown.
  const expired = {
    ...(scope.agentId || scope.userId ? { routine: { ...(scope.agentId ? { agentId: scope.agentId } : {}), ...(scope.userId ? { ownerUserId: scope.userId } : {}) } } : {}),
    status: "running",
    OR: [
      { leaseExpiresAt: { lte: now } },
      { leaseExpiresAt: null, createdAt: { lte: new Date(now.getTime() - ROUTINE_LEASE_MS) } },
    ],
  }
  const rows = await prisma.novaAgentRoutineRun.findMany({
    where: expired, select: { id: true, claimToken: true, agentSessionId: true }, take: 100,
    orderBy: { createdAt: "asc" },
  })
  let recovered = 0
  for (const row of rows) {
    const changed = await prisma.$transaction(async (tx) => {
      const result = await tx.novaAgentRoutineRun.updateMany({
        where: { ...expired, id: row.id, claimToken: row.claimToken },
        data: { status: "uncertain", reason: UNCERTAIN_ROUTINE_REASON, completedAt: now, claimToken: null, leaseExpiresAt: null },
      })
      if (result.count && row.agentSessionId) await tx.agentSession.updateMany({
        where: { id: row.agentSessionId, status: "active" },
        data: { status: "failed", completedAt: now },
      })
      return result.count
    })
    recovered += changed
  }
  return recovered
}
