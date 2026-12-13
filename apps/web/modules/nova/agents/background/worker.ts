import prisma from "@super/db"
import { ensureHarnessToken } from "../../harness/auth"
import { resumeHarnessInput } from "../../harness/durable-store"
import { agentTurnFor } from "../../providers/agent-turn"
import { routineInference } from "../../routines/inference"
import { readQueuedDelivery } from "../../sessions/service"
import { SessionBusyError } from "../../sessions/continuity"
import { runWebTurn } from "../../sessions/turn"
import { turnSchema } from "../../sessions/turn-contract"
import { getLocalWorktreeBinding } from "../../local-projects/worktree-binding"
import { backgroundAgentsEnabled, backgroundHostIssue } from "./policy"
import { expireMissedRoutineTasks } from "../../routines/missed-task"

async function waiting(runId: string, reason: string, nextAction: string) {
  await prisma.agentRun.updateMany({ where: { id: runId, status: { in: ["queued", "awaiting_input"] }, cancellationAt: null }, data: { waitingReason: reason, nextAction } })
  return { status: "waiting" }
}

export async function executeAgentTask(runId: string) {
  if (!backgroundAgentsEnabled()) return { status: "disabled" }
  await expireMissedRoutineTasks(new Date(), { taskId: runId })
  const run = await prisma.agentRun.findFirst({
    where: { id: runId, status: { in: ["queued", "awaiting_input"] }, cancellationAt: null, agentSession: { agentId: { not: null } } },
    include: { agentSession: { include: { agent: true, routineRun: { include: { routine: true } }, initiatorMembership: { include: { user: true } } } } },
  })
  if (!run) return { status: "replayed" }
  const { agent, initiatorMembership: member } = run.agentSession
  const trigger = run.agentSession.routineRun
  if (trigger && (trigger.cancellationAt || trigger.routine.status !== "active")) {
    return waiting(runId, "The routine is paused or cancelled", "Resume the routine or cancel this task")
  }
  if (!agent || !member || member.status !== "active" || agent.ownerUserId !== member.userId || agent.organizationId !== run.agentSession.organizationId || agent.status !== "active") {
    return waiting(runId, "Agent or account authorization is unavailable", "Restore this agent and its active owner membership, or cancel the task")
  }
  let raw: unknown
  try {
    raw = run.status === "awaiting_input"
      ? await resumeHarnessInput(member.userId, run.agentSessionId, run.id)
      : await readQueuedDelivery(member.userId, run.agentSessionId, run.id)
  } catch {
    return waiting(runId, run.status === "awaiting_input" ? "Waiting for an answer or approval" : "Saved task is unavailable", "Open the conversation to resolve this task")
  }
  const parsed = turnSchema.safeParse(raw)
  if (!parsed.success) return waiting(runId, "Saved request is no longer supported", "Cancel this task and submit a new request")
  const input = parsed.data
  const hostIssue = backgroundHostIssue(agent, input)
  if (hostIssue || await getLocalWorktreeBinding(member.userId, run.agentSessionId)) return waiting(runId, hostIssue ?? "A local workspace requires an interactive desktop host", "Open this conversation on its authorized computer")
  if (input.provider && agentTurnFor(input.provider)) return waiting(runId, "This provider requires an interactive conversation", "Open the conversation to start this task")
  try {
    const signal = AbortSignal.timeout(540_000)
    // Resolve only the admitted provider/model. Changing the agent profile does
    // not substitute execution resources for an already admitted request.
    const inference = await routineInference(member.userId, { provider: input.provider ?? null, model: input.model ?? null, effort: input.effort ?? agent.effort }, signal, run.agentSessionId)
    const { token } = await ensureHarnessToken({ email: member.user.email, name: member.user.name, background: true })
    for await (const event of runWebTurn({
      ...input, ...inference, userId: member.userId, sessionId: run.agentSessionId, harnessToken: token, signal, requireCompleteResult: true,
      resumeRunId: run.status === "awaiting_input" ? run.id : undefined,
      deliveryRunId: run.status === "queued" ? run.id : undefined,
    })) {
      if (event.type === "finish" && event.reason === "busy") return waiting(runId, "Waiting for agent or workspace capacity", "Nova will retry when capacity becomes available")
      if (event.type === "error") await waiting(runId, event.message.slice(0, 500), "Open the conversation to repair this request, or cancel the task")
      if (event.type === "finish" && event.reason === "awaiting_input") await waiting(runId, "Waiting for your answer or approval", "Open the conversation to review the exact action or answer")
      if (event.type === "status" && event.runId) {
        await prisma.agentRun.updateMany({ where: { id: runId, status: { in: ["gathering_context", "planning", "executing", "delivering"] } }, data: { progressSummary: event.message.slice(0, 1000), waitingReason: null, nextAction: null } })
      }
    }
    return { status: "observed" }
  } catch (error) {
    // Never return an executing attempt to the queue. Its lease reconciler
    // holds uncertainty if the worker vanished after an unconfirmed effect.
    return waiting(runId, error instanceof SessionBusyError ? "Waiting for agent or workspace capacity" : "Provider or execution setup is unavailable", error instanceof SessionBusyError ? "Nova will retry when capacity becomes available" : "Check Models settings and this conversation; cancel if the request is no longer needed")
  }
}
