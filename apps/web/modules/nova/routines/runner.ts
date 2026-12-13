import { agentCapabilityGuard } from "../agents/capability-service"
import { personalAgentTools } from "../agents/personal-tools"
import { listAgentFacts } from "../agent-memory/facts"
import prisma, { type Prisma } from "@super/db"
import { inngest } from "@/inngest/client"
import { ensureHarnessToken } from "@/modules/nova/harness/auth"
import { streamHarnessAgent } from "@/modules/nova/harness/agent"
import { searchAgentMemory } from "../agent-memory/service"
import { watchCancellation } from "../sessions/desktop-cancellation"
import { executionHost } from "../agents/host-contract"
import { routineInference } from "./inference"
import { routineInputSchema, routineSlot } from "./contracts"
import { latestRoutineSlot } from "./missed-schedule"
import { backgroundAgentsEnabled } from "../agents/background/policy"
import { admitRoutineTask } from "./background"
import { expireMissedRoutineTasks } from "./missed-task"
import { routineMessages } from "./prompt"
import { reconcileTurnClaims } from "../sessions/recovery"
import { assertRoutineClaim, claimRoutineRun, reconcileRoutineClaims, routineClaimWhere, RoutineLeaseLost, ROUTINE_TIMEOUT_MS, UNCERTAIN_ROUTINE_REASON } from "./lifecycle"
function json(value: unknown): Prisma.InputJsonValue { return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue }
export async function queueRoutine(id: string, deliveryId: string) {
  const routine = await prisma.novaAgentRoutine.findFirst({ where: { id, status: "active", agent: { status: "active" }, runs: { none: { status: "uncertain" } } }, include: { agent: true } })
  if (!routine) return null
  const run = await prisma.novaAgentRoutineRun.upsert({ where: { routineId_deliveryId: { routineId: id, deliveryId } }, create: { routineId: id, deliveryId }, update: {}, select: { id: true, status: true } })
  if (run.status === "queued") await inngest.send({ name: "nova/agent-routine.run", data: { routineId: id, runId: run.id } })
  return run
}
export async function reconcileRoutines(now = new Date()) {
  if (backgroundAgentsEnabled()) await expireMissedRoutineTasks(now)
  const recovered = await reconcileRoutineClaims(now)
  const recoveredTurns = await reconcileTurnClaims(now)
  const pending = await prisma.novaAgentRoutineRun.findMany({ where: { status: "queued", routine: { status: "active", agent: { status: "active" }, runs: { none: { status: "uncertain" } } } }, select: { id: true, routineId: true }, orderBy: [{ startedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }], take: 100 })
  for (const run of pending) await inngest.send({ name: "nova/agent-routine.run", data: { routineId: run.routineId, runId: run.id } })
  const rows = await prisma.novaAgentRoutine.findMany({ where: { status: "active", agent: { status: "active" }, runs: { none: { status: "uncertain" } } }, take: 1000 })
  let scheduled = 0
  // Inngest cron invocations can arrive a little late. Check a short trailing
  // window so a routine scheduled on the minute is not lost to that jitter.
  const slots = Array.from({ length: 6 }, (_, index) => new Date(now.getTime() - index * 60_000))
  for (const row of rows) {
    const parsed = routineInputSchema.safeParse(row)
    if (!parsed.success) { console.warn("[nova/routines] Invalid schedule skipped", { routineId: row.id }); continue }
    const input = parsed.data
    if (backgroundAgentsEnabled()) {
      // Cursor and unique scheduled delivery commit together. Event publication
      // can fail safely: queued-run maintenance will publish it again.
      const run = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM nova_agent_routine WHERE id = ${row.id} FOR UPDATE`
        const current = await tx.novaAgentRoutine.findFirst({ where: { id: row.id, status: "active", agent: { status: "active" }, runs: { none: { status: "uncertain" } } } })
        if (!current || current.scheduleCursorAt >= now) return null
        const slot = latestRoutineSlot(routineInputSchema.parse(current), current.scheduleCursorAt, now)
        await tx.novaAgentRoutine.update({ where: { id: row.id }, data: { scheduleCursorAt: now } })
        if (!slot) return null
        return tx.novaAgentRoutineRun.upsert({ where: { routineId_deliveryId: { routineId: row.id, deliveryId: `schedule:${slot}` } }, create: { routineId: row.id, deliveryId: `schedule:${slot}` }, update: {}, select: { id: true } })
      })
      if (run) { scheduled++; await inngest.send({ name: "nova/agent-routine.run", data: { routineId: row.id, runId: run.id } }) }
      continue
    }
    for (const candidate of slots) {
      const slot = routineSlot(input, candidate)
      if (slot && await queueRoutine(row.id, `schedule:${slot}`)) scheduled++
    }
  }
  return { queued: pending.length, scheduled, recovered, recoveredTurns }
}
export async function executeRoutineRun(runId: string) {
  if (backgroundAgentsEnabled()) await expireMissedRoutineTasks(new Date(), { routineRunId: runId })
  const claimToken = crypto.randomUUID()
  const startedAt = new Date()
  const deadline = AbortSignal.timeout(ROUTINE_TIMEOUT_MS)
  const claim = await claimRoutineRun(runId, claimToken, startedAt)
  if (claim !== "claimed") return { status: claim }
  const cancellation = watchCancellation(async () => Boolean((await prisma.novaAgentRoutineRun.findUnique({ where: { id: runId }, select: { cancellationAt: true } }))?.cancellationAt))
  const signal = AbortSignal.any([deadline, cancellation.signal])
  let session: { id: string } | null = null
  let inferenceStarted = false
  try {
    const row = await prisma.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: runId }, include: { routine: { include: { agent: true, ownerUser: true } } } })
    const routine = row.routine
    if (routine.status !== "active" || routine.agent.status !== "active") {
      await prisma.novaAgentRoutineRun.updateMany({ where: routineClaimWhere(runId, claimToken), data: { status: "cancelled", claimToken: null, leaseExpiresAt: null, reason: "Routine paused or agent archived before execution.", completedAt: new Date() } })
      return { status: "cancelled" }
    }
    if (executionHost(routine.agent.executionHost).kind === "desktop") {
      await prisma.novaAgentRoutineRun.updateMany({ where: routineClaimWhere(runId, claimToken), data: { status: "queued", claimToken: null, leaseExpiresAt: null, reason: "Waiting: this routine requires cloud execution. Desktop computer actions require an interactive turn." } })
      return { status: "waiting" }
    }
    if (backgroundAgentsEnabled()) {
      const admitted = await admitRoutineTask(runId, claimToken)
      // A lost publication is repaired by the background task scanner.
      await inngest.send({ name: "nova/agent-task.run", data: { runId: admitted.runId } }).catch(() => console.warn("[nova/routines] Background dispatch deferred", { runId }))
      return { status: "dispatched", sessionId: admitted.sessionId }
    }
    const input = routineInputSchema.parse(routine)
    const { token } = await ensureHarnessToken({ email: routine.ownerUser.email, name: routine.ownerUser.name, background: true })
    session = await prisma.$transaction(async (tx) => {
      await assertRoutineClaim(tx, runId, claimToken)
      const created = await tx.agentSession.create({ data: { organizationId: routine.organizationId, initiatorMembershipId: (await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: routine.organizationId, userId: routine.ownerUserId } }, select: { id: true } })).id, agentId: routine.agentId, objective: input.name, mode: "agent", nextSequence: 2, policySnapshot: json({ product: "bot-agent", agentId: routine.agentId, routineId: routine.id, separateThread: input.separateThread, execution: { host: "cloud", provider: routine.agent.provider, model: routine.agent.model, effort: routine.agent.effort }, agentProfile: { id: routine.agent.id, capabilities: routine.agent.capabilities, updatedAt: routine.agent.updatedAt, instructions: routine.agent.instructions } }) } })
      await tx.sessionSurface.create({ data: { agentSessionId: created.id, provider: "web", surfaceKey: `${routine.organizationId}:routine:${created.id}`, externalSurfaceId: created.id } })
      await tx.agentSessionMessage.create({ data: { agentSessionId: created.id, sequence: 1, role: "user", content: `${routine.agent.instructions}\n\nRoutine instructions:\n${input.instructions}`, senderType: "routine", senderId: routine.id } })
      await tx.novaAgentRoutineRun.update({ where: { id: runId }, data: { agentSessionId: created.id } })
      return created
    })
    let body = ""
    let finished = false
    const inference = await routineInference(routine.ownerUserId, routine.agent, signal, session.id)
    const guard = agentCapabilityGuard(routine.ownerUserId, routine.agentId)
    const capabilityPolicy = await guard.load()
    const personal = personalAgentTools(routine.ownerUserId, routine.agentId, session.id)
    const essential = capabilityPolicy.memory !== "none" ? await listAgentFacts(routine.ownerUserId, routine.agentId).then((facts) => facts.filter((fact) => fact.essential).map((fact) => fact.content)) : []
    const memories = capabilityPolicy.memory === "none" ? [] : await searchAgentMemory({ userId: routine.ownerUserId, agentId: routine.agentId, query: input.instructions, limit: 5 })
      .then((matches) => matches.map((match) => match.content))
      .catch((error) => {
        console.warn("[nova/routines] Memory unavailable", { runId, error: error instanceof Error ? error.name : "UnknownError" })
        return []
      })
    signal.throwIfAborted()
    await prisma.$transaction((tx) => assertRoutineClaim(tx, runId, claimToken))
    inferenceStarted = true
    for await (const part of streamHarnessAgent({ capabilityPolicy, assertCapability: guard.assert, extraTools: personal.tools, executeExtraTool: personal.execute, token, mode: "agent", unattended: true, ...inference, signal, messages: routineMessages(routine.agent, input.instructions, [...essential, ...memories], routine.agent.effort) })) { if (part.type === "text") body += part.content; if (part.type === "finish") finished = ["stop", "completed", "end_turn"].includes(part.reason ?? ""); if (body.length > 100_000) throw new Error("Routine output exceeded its budget") }
    signal.throwIfAborted()
    if (!finished || !body.trim()) throw new Error("Routine did not produce a complete result")
    await prisma.$transaction(async (tx) => { await assertRoutineClaim(tx, runId, claimToken); await tx.agentSessionMessage.create({ data: { agentSessionId: session!.id, sequence: 2, role: "assistant", content: body, senderType: "routine", senderId: routine.id } }); await tx.agentSession.update({ where: { id: session!.id }, data: { status: "completed", completedAt: new Date() } }); await tx.novaAgentRoutineRun.update({ where: { id: runId }, data: { status: "completed", claimToken: null, leaseExpiresAt: null, agentSessionId: session!.id, completedAt: new Date() } }); await tx.novaAgentRoutine.update({ where: { id: routine.id }, data: { lastRunAt: new Date() } }) })
    return { status: "completed", sessionId: session.id }
  } catch (error) {
    if (error instanceof RoutineLeaseLost) return { status: "uncertain" }
    // Once inference starts, a failed response may follow an external effect.
    // Preserve that uncertainty instead of advertising the delivery as retryable.
    const status = inferenceStarted ? "uncertain" : cancellation.signal.aborted ? "cancelled" : "failed"
    await prisma.$transaction(async (tx) => {
      await assertRoutineClaim(tx, runId, claimToken)
      if (session) await tx.agentSession.update({ where: { id: session.id }, data: { status: "failed", completedAt: new Date() } })
      await tx.novaAgentRoutineRun.update({ where: { id: runId }, data: {
        status, claimToken: null, leaseExpiresAt: null,
        reason: inferenceStarted ? UNCERTAIN_ROUTINE_REASON : error instanceof Error ? error.message.slice(0, 500) : "Routine failed",
        completedAt: new Date(),
      } })
    }).catch((closeoutError) => {
      if (!(closeoutError instanceof RoutineLeaseLost)) throw closeoutError
    })
    throw error
  } finally { cancellation.close() }
}
