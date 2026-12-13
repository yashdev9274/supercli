import prisma from "@super/db"
import { DEFAULT_NOVA_MODEL } from "../../nova-web/models"
import { assertRoutineClaim } from "./lifecycle"

/** Atomically converts a scheduled delivery into the shared durable task lane. */
export async function admitRoutineTask(runId: string, claimToken: string) {
  return prisma.$transaction(async (tx) => {
    await assertRoutineClaim(tx, runId, claimToken)
    const row = await tx.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: runId }, include: { routine: { include: { agent: true } } } })
    const { routine } = row
    const member = await tx.organizationMembership.findUnique({ where: { organizationId_userId: { organizationId: routine.organizationId, userId: routine.ownerUserId } } })
    if (!member || member.status !== "active" || routine.status !== "active" || routine.agent.status !== "active" || row.cancellationAt) throw new Error("Routine authorization changed before admission")
    const provider = routine.agent.provider?.trim() || "supercode"
    const model = routine.agent.model?.trim() || (provider === "supercode" ? DEFAULT_NOVA_MODEL : "")
    if (!model) throw new Error("Select a model for this agent before running routines")
    const selection = { provider, model }
    const content = `Scheduled routine: ${routine.name}\n\n${routine.instructions}`
    const session = await tx.agentSession.create({ data: { organizationId: routine.organizationId, initiatorMembershipId: member.id, agentId: routine.agentId, objective: routine.name, mode: "agent", nextSequence: 3, policySnapshot: { product: "bot-agent", routineId: routine.id, execution: { host: "cloud", ...selection } } } })
    const surface = await tx.sessionSurface.create({ data: { agentSessionId: session.id, provider: "web", surfaceKey: `${routine.organizationId}:routine:${session.id}`, externalSurfaceId: session.id } })
    const run = await tx.agentRun.create({ data: { agentSessionId: session.id, status: "queued", policySnapshot: { mode: "web_engineer", product: "bot-agent", deliveryRequest: { content, ...selection, effort: routine.agent.effort, mode: "agent", references: [], localAttachments: [] } } } })
    await tx.agentSessionMessage.create({ data: { agentSessionId: session.id, surfaceId: surface.id, sequence: 1, role: "user", content, senderType: "routine", senderId: routine.id, metadata: { runId: run.id } } })
    await tx.agentActivity.create({ data: { agentSessionId: session.id, surfaceId: surface.id, runId: run.id, sequence: 2, type: "acknowledgement", status: "queued", title: "Routine queued", body: "Scheduled task saved. Results and any required approval will remain available on this agent." } })
    await tx.novaAgentRoutineRun.update({ where: { id: runId }, data: { status: "dispatched", claimToken: null, leaseExpiresAt: null, agentSessionId: session.id, reason: "Admitted to this agent’s background tasks" } })
    return { runId: run.id, sessionId: session.id }
  })
}

export async function reconcileDispatchedRoutines() {
  const rows = await prisma.novaAgentRoutineRun.findMany({ where: { status: "dispatched", agentSession: { runs: { some: { status: { in: ["completed", "failed", "cancelled", "uncertain", "interrupted"] } } } } }, include: { agentSession: { include: { runs: { orderBy: { createdAt: "asc" }, take: 1 } } } }, take: 100 })
  for (const row of rows) {
    const task = row.agentSession?.runs[0]
    if (!task) continue
    await prisma.$transaction(async (tx) => {
      const changed = await tx.novaAgentRoutineRun.updateMany({ where: { id: row.id, status: "dispatched" }, data: { status: task.status, completedAt: task.completedAt ?? new Date(), reason: task.waitingReason ?? (task.status === "uncertain" ? "Review the interrupted task in its conversation before continuing" : null) } })
      if (changed.count && task.status === "completed") await tx.novaAgentRoutine.update({ where: { id: row.routineId }, data: { lastRunAt: task.completedAt ?? new Date() } })
    })
  }
  return rows.length
}
