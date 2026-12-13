import prisma from "@super/db"
import { inngest } from "@/inngest/client"
import { reconcileTurnClaims } from "../../sessions/recovery"
import { reconcileRoutineClaims } from "../../routines/lifecycle"
import { reconcileDispatchedRoutines } from "../../routines/background"
import { expireMissedRoutineTasks } from "../../routines/missed-task"
import { backgroundAgentsEnabled } from "./policy"
import { reconcileAgentOutputs } from "./outputs"

export async function expireAgentInteractions(now = new Date()) {
  const rows = await prisma.agentActivity.findMany({ where: { type: "harness_interaction", status: "pending", run: { status: "awaiting_input", agentSession: { agentId: { not: null } } } }, orderBy: { updatedAt: "asc" }, take: 100 })
  let expired = 0
  for (const row of rows) {
    const data = row.data as { expiresAt?: string; invocationId?: string } | null
    if (!data?.expiresAt || !data.invocationId || !row.runId || Date.parse(data.expiresAt) > now.getTime()) continue
    expired += await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM agent_run WHERE id = ${row.runId} FOR UPDATE`
      const changed = await tx.agentActivity.updateMany({ where: { id: row.id, status: "pending" }, data: { status: "expired" } })
      if (!changed.count) return 0
      const uncertain = await tx.toolInvocation.count({ where: { runId: row.runId!, status: "executing" } }) > 0
      await tx.toolInvocation.updateMany({ where: { runId: row.runId!, status: { in: ["awaiting_input", "approved", "pending"] } }, data: { status: "cancelled", completedAt: now } })
      await tx.agentRun.updateMany({ where: { id: row.runId!, status: "awaiting_input" }, data: { status: uncertain ? "uncertain" : "cancelled", cancellationAt: now, completedAt: now, executionLeaseExpiresAt: null, version: { increment: 1 }, waitingReason: "The approval or question expired", nextAction: uncertain ? "Review external effects in this conversation" : "Submit a new request to continue" } })
      if (!uncertain) await tx.agentSession.updateMany({ where: { id: row.agentSessionId, activeRunId: row.runId }, data: { activeRunId: null } })
      return 1
    })
  }
  return expired
}

export async function reconcileAgentBackground(now = new Date()) {
  if (!backgroundAgentsEnabled()) return { disabled: true }
  await reconcileTurnClaims(now)
  await reconcileRoutineClaims(now)
  await reconcileDispatchedRoutines()
  const expired = await expireAgentInteractions(now)
  await expireMissedRoutineTasks(now)
  const runs = await prisma.agentRun.findMany({
    where: { status: { in: ["queued", "awaiting_input"] }, cancellationAt: null, agentSession: { agent: { status: "active" }, initiatorMembership: { status: "active" } }, policySnapshot: { path: ["mode"], equals: "web_engineer" } },
    orderBy: { updatedAt: "asc" }, select: { id: true }, take: 100,
  })
  for (const run of runs) await inngest.send({ name: "nova/agent-task.run", data: { runId: run.id } })
  const delivered = await reconcileAgentOutputs()
  return { dispatched: runs.length, expired, delivered }
}
