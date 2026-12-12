import prisma from "@super/db"
import { reconcileTurnClaims } from "../sessions/recovery"
import { reconcileRoutineClaims } from "../routines/lifecycle"
import { getAgent } from "./service"

export type AgentTask = { id: string; source: "chat" | "routine"; status: string; title: string; reason: string | null; sessionId: string | null; createdAt: string }

export async function listAgentTasks(userId: string, agentId: string): Promise<AgentTask[]> {
  await getAgent(userId, agentId)
  await Promise.all([reconcileTurnClaims(new Date(), { agentId, userId }), reconcileRoutineClaims(new Date(), { agentId, userId })])
  const [runs, routines] = await Promise.all([
    prisma.agentRun.findMany({ where: { agentSession: { agentId, initiatorMembership: { userId, status: "active" } } },
      select: { id: true, status: true, agentSessionId: true, createdAt: true, agentSession: { select: { objective: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.novaAgentRoutineRun.findMany({ where: { routine: { agentId, ownerUserId: userId } },
      select: { id: true, status: true, reason: true, agentSessionId: true, createdAt: true, routine: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
  ])
  return [
    ...runs.map((run): AgentTask => ({ id: run.id, source: "chat", status: run.status, title: run.agentSession.objective, reason: run.status === "queued" ? "Waiting to start" : run.status === "uncertain" ? "Review this conversation’s interrupted execution before continuing" : null, sessionId: run.agentSessionId, createdAt: run.createdAt.toISOString() })),
    ...routines.map((run): AgentTask => ({ id: run.id, source: "routine", status: run.status, title: run.routine.name, reason: run.reason, sessionId: run.agentSessionId, createdAt: run.createdAt.toISOString() })),
  ].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 50)
}
