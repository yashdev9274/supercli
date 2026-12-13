import prisma from "@super/db"
import { reconcileTurnClaims } from "../sessions/recovery"
import { reconcileRoutineClaims } from "../routines/lifecycle"
import { getAgent } from "./service"

export type AgentTask = { id: string; source: "chat" | "routine"; status: string; title: string; reason: string | null; sessionId: string | null; createdAt: string; progress?: string | null; nextAction?: string | null }

export async function listAgentTasks(userId: string, agentId: string): Promise<AgentTask[]> {
  await getAgent(userId, agentId)
  await Promise.all([reconcileTurnClaims(new Date(), { agentId, userId }), reconcileRoutineClaims(new Date(), { agentId, userId })])
  const [runs, routines] = await Promise.all([
    prisma.agentRun.findMany({ where: { agentSession: { agentId, routineRun: null, initiatorMembership: { userId, status: "active" } } },
      select: { id: true, status: true, agentSessionId: true, createdAt: true, progressSummary: true, waitingReason: true, nextAction: true, agentSession: { select: { objective: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.novaAgentRoutineRun.findMany({ where: { routine: { agentId, ownerUserId: userId } },
      select: { id: true, status: true, reason: true, agentSessionId: true, createdAt: true, routine: { select: { name: true } }, agentSession: { select: { runs: { orderBy: { createdAt: "asc" }, take: 1, select: { status: true, progressSummary: true, waitingReason: true, nextAction: true } } } } }, orderBy: { createdAt: "desc" }, take: 50 }),
  ])
  return [
    ...runs.map((run): AgentTask => ({ id: run.id, source: "chat", status: run.status, title: run.agentSession.objective, reason: run.waitingReason ?? (run.status === "queued" ? "Waiting to start" : run.status === "awaiting_input" ? "Waiting for your answer or approval" : run.status === "uncertain" ? "Review this conversation’s interrupted execution before continuing" : null), progress: run.progressSummary, nextAction: run.nextAction ?? (["awaiting_input", "uncertain"].includes(run.status) ? "Open the conversation to review and continue" : null), sessionId: run.agentSessionId, createdAt: run.createdAt.toISOString() })),
    ...routines.map((run): AgentTask => { const task = run.status === "dispatched" ? run.agentSession?.runs[0] : null; return { id: run.id, source: "routine", status: task?.status ?? run.status, title: run.routine.name, reason: task?.waitingReason ?? run.reason, progress: task?.progressSummary, nextAction: task?.nextAction ?? (task?.status === "awaiting_input" ? "Open the conversation to answer or approve" : null), sessionId: run.agentSessionId, createdAt: run.createdAt.toISOString() } }),
  ].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 50)
}
