import prisma from "@super/db"
import { getAgent } from "../service"
import { backgroundAgentsEnabled } from "./policy"
import { reconcileDispatchedRoutines } from "../../routines/background"

// This scanner repairs a crash between execution commit and output creation.
// Only missing output receipts are selected, so old results cannot starve new ones.
export async function reconcileAgentOutputs() {
  if (!backgroundAgentsEnabled()) return 0
  await reconcileDispatchedRoutines()
  const [chats, routines] = await Promise.all([
    prisma.agentRun.findMany({
      where: { status: "completed", output: null, agentSession: { agentId: { not: null }, routineRun: null }, activities: { some: { type: "response", status: "completed", body: { not: null } } }, policySnapshot: { path: ["product"], equals: "bot-agent" } },
      include: { agentSession: { include: { agent: true } }, activities: { where: { type: "response", status: "completed" }, orderBy: { sequence: "desc" }, take: 1 } },
      orderBy: { completedAt: "asc" }, take: 100,
    }),
    prisma.novaAgentRoutineRun.findMany({ where: { status: "completed", output: null, agentSessionId: { not: null } }, include: { routine: true, agentSession: { include: { runs: { orderBy: { createdAt: "asc" }, take: 1, include: { activities: { where: { type: "response", status: "completed" }, take: 1 } } }, messages: { where: { role: "assistant", senderType: "routine" }, orderBy: { sequence: "asc" }, take: 1 } } } }, orderBy: { completedAt: "asc" }, take: 100 }),
  ])
  for (const run of chats) {
    const agent = run.agentSession.agent
    const body = run.activities[0]?.body
    if (!agent || !body) continue
    const key = `chat:${run.id}:in_app`
    await prisma.novaAgentOutput.createMany({ skipDuplicates: true, data: [{ deduplicationKey: key, chatRunId: run.id, source: "chat", taskId: run.id, agentId: agent.id, ownerUserId: agent.ownerUserId, sessionId: run.agentSessionId, title: run.agentSession.objective.slice(0, 160), body }] })
  }
  for (const run of routines) {
    const body = run.agentSession?.runs[0]?.activities[0]?.body ?? run.agentSession?.messages[0]?.content
    if (!body || !run.agentSessionId) continue
    const key = `routine:${run.id}:in_app`
    await prisma.novaAgentOutput.createMany({ skipDuplicates: true, data: [{ deduplicationKey: key, routineRunId: run.id, source: "routine", taskId: run.id, agentId: run.routine.agentId, ownerUserId: run.routine.ownerUserId, sessionId: run.agentSessionId, title: run.routine.name, body }] })
  }
  // The delivered receipt itself is the in-app notification: one atomic state
  // change makes it visible. Repeating delivery cannot create another output.
  const delivered = await prisma.novaAgentOutput.updateMany({ where: { status: "pending", destination: "in_app" }, data: { status: "delivered", attempt: { increment: 1 }, deliveredAt: new Date() } })
  return delivered.count
}

export async function listAgentOutputs(userId: string, agentId: string) {
  await getAgent(userId, agentId)
  const rows = await prisma.novaAgentOutput.findMany({ where: { ownerUserId: userId, agentId, status: "delivered" }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, sessionId: true, title: true, readAt: true, deliveredAt: true } })
  return rows.map((row) => ({ ...row, readAt: row.readAt?.toISOString() ?? null, deliveredAt: row.deliveredAt?.toISOString() ?? null }))
}

export async function readAgentOutput(userId: string, agentId: string, id: string) {
  await getAgent(userId, agentId)
  await prisma.novaAgentOutput.updateMany({ where: { id, agentId, ownerUserId: userId, status: "delivered", readAt: null }, data: { readAt: new Date() } })
}
