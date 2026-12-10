import prisma, { type Prisma } from "@super/db"
import { inngest } from "@/inngest/client"
import { ensureHarnessToken } from "@/modules/nova/harness/auth"
import { streamHarnessAgent } from "@/modules/nova/harness/agent"
import { searchAgentMemory } from "../agent-memory/service"
import { routineInference } from "./inference"
import { routineInputSchema, routineSlot } from "./contracts"
import { routineMessages } from "./prompt"
function json(value: unknown): Prisma.InputJsonValue { return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue }
export async function queueRoutine(id: string, deliveryId: string) {
  const routine = await prisma.novaAgentRoutine.findFirst({ where: { id, status: "active" }, include: { agent: true } })
  if (!routine) return null
  const run = await prisma.novaAgentRoutineRun.upsert({ where: { routineId_deliveryId: { routineId: id, deliveryId } }, create: { routineId: id, deliveryId }, update: {}, select: { id: true, status: true } })
  if (run.status === "queued") await inngest.send({ name: "nova/agent-routine.run", data: { routineId: id, runId: run.id } })
  return run
}
export async function reconcileRoutines(now = new Date()) {
  const pending = await prisma.novaAgentRoutineRun.findMany({ where: { status: "queued", routine: { status: "active" } }, select: { id: true, routineId: true }, orderBy: { createdAt: "asc" }, take: 100 })
  for (const run of pending) await inngest.send({ name: "nova/agent-routine.run", data: { routineId: run.routineId, runId: run.id } })
  const rows = await prisma.novaAgentRoutine.findMany({ where: { status: "active" }, take: 1000 })
  let scheduled = 0
  // Inngest cron invocations can arrive a little late. Check a short trailing
  // window so a routine scheduled on the minute is not lost to that jitter.
  const slots = Array.from({ length: 6 }, (_, index) => new Date(now.getTime() - index * 60_000))
  for (const row of rows) {
    const input = routineInputSchema.parse(row)
    for (const candidate of slots) {
      const slot = routineSlot(input, candidate)
      if (slot && await queueRoutine(row.id, `schedule:${slot}`)) scheduled++
    }
  }
  return { queued: pending.length, scheduled }
}
export async function executeRoutineRun(runId: string) {
  const claimed = await prisma.novaAgentRoutineRun.updateMany({ where: { id: runId, status: "queued" }, data: { status: "running" } })
  if (!claimed.count) return { status: "replayed" }
  const row = await prisma.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: runId }, include: { routine: { include: { agent: true, ownerUser: true } } } })
  const routine = row.routine
  const input = routineInputSchema.parse(routine)
  let session: { id: string } | null = null
  try {
    const { token } = await ensureHarnessToken({ email: routine.ownerUser.email, name: routine.ownerUser.name, background: true })
    session = await prisma.agentSession.create({ data: { organizationId: routine.organizationId, initiatorMembershipId: (await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: routine.organizationId, userId: routine.ownerUserId } }, select: { id: true } })).id, agentId: routine.agentId, objective: input.name, mode: "agent", nextSequence: 2, policySnapshot: json({ routineId: routine.id, separateThread: input.separateThread }) } })
    await prisma.sessionSurface.create({ data: { agentSessionId: session.id, provider: "web", surfaceKey: `${routine.organizationId}:routine:${session.id}`, externalSurfaceId: session.id } })
    await prisma.agentSessionMessage.create({ data: { agentSessionId: session.id, sequence: 1, role: "user", content: `${routine.agent.instructions}\n\nRoutine instructions:\n${input.instructions}`, senderType: "routine", senderId: routine.id } })
    let body = ""
    let finished = false
    const signal = AbortSignal.timeout(240_000)
    const inference = await routineInference(routine.ownerUserId, routine.agent, signal, session.id)
    const memories = await searchAgentMemory({ userId: routine.ownerUserId, agentId: routine.agentId, query: input.instructions, limit: 5 })
      .then((matches) => matches.map((match) => match.content))
      .catch((error) => {
        console.warn("[nova/routines] Memory unavailable", { runId, error: error instanceof Error ? error.name : "UnknownError" })
        return []
      })
    for await (const part of streamHarnessAgent({ token, mode: "agent", unattended: true, ...inference, signal, messages: routineMessages(routine.agent, input.instructions, memories, routine.agent.effort) })) { if (part.type === "text") body += part.content; if (part.type === "finish") finished = ["stop", "completed", "end_turn"].includes(part.reason ?? ""); if (body.length > 100_000) throw new Error("Routine output exceeded its budget") }
    if (!finished || !body.trim()) throw new Error("Routine did not produce a complete result")
    await prisma.$transaction(async (tx) => { await tx.agentSessionMessage.create({ data: { agentSessionId: session!.id, sequence: 2, role: "assistant", content: body, senderType: "routine", senderId: routine.id } }); await tx.agentSession.update({ where: { id: session!.id }, data: { status: "completed", completedAt: new Date() } }); await tx.novaAgentRoutineRun.update({ where: { id: runId }, data: { status: "completed", agentSessionId: session!.id, completedAt: new Date() } }); await tx.novaAgentRoutine.update({ where: { id: routine.id }, data: { lastRunAt: new Date() } }) })
    return { status: "completed", sessionId: session.id }
  } catch (error) {
    if (session) await prisma.agentSession.update({ where: { id: session.id }, data: { status: "failed", completedAt: new Date() } })
    await prisma.novaAgentRoutineRun.update({ where: { id: runId }, data: { status: "failed", reason: error instanceof Error ? error.message.slice(0, 500) : "Routine failed", completedAt: new Date() } })
    throw error
  }
}
