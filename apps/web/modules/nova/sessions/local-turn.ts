import { restrictedCapabilities } from "../agents/capabilities"
import prisma from "@super/db"
import { z } from "zod"
import { executionHost } from "../agents/host-contract"
import { buildTurnContext } from "./turn"
import { providerHandoffContext } from "./continuity"
import { postSessionMessage } from "./service"
import { TURN_LEASE_MS, UNCERTAIN_TURN_MESSAGE } from "./recovery"

export const localTurnInput = z.object({ content: z.string().trim().min(1).max(20_000), clientMessageId: z.string().uuid(), model: z.string().min(1).max(160), mode: z.enum(["chat", "plan"]), workspaceId: z.string().min(1).max(128).optional() }).strict()
export const localTurnResult = z.object({ runId: z.string().min(1).max(128), token: z.string().uuid(), body: z.string().max(100_000), completed: z.boolean() }).strict().refine((value) => !value.completed || Boolean(value.body.trim()), "A completed local turn must include its result")

async function ownedSession(userId: string, sessionId: string) {
  const session = await prisma.agentSession.findFirst({ where: {
    id: sessionId, initiatorMembership: { userId, status: "active" }, organization: { memberships: { some: { userId, status: "active" } } },
  }, select: { id: true, agent: { select: { executionHost: true, capabilities: true } }, localWorkspaceBinding: true } })
  if (!session) throw new Error("Conversation not found")
  return session
}

export async function localTurnStatus(userId: string, sessionId: string, runId: string) {
  const session = await ownedSession(userId, sessionId)
  const policyRevoked = Boolean(session.agent && restrictedCapabilities(session.agent.capabilities))
  const run = await prisma.agentRun.findFirst({ where: { id: runId, agentSessionId: sessionId }, select: { status: true, cancellationAt: true } })
  if (!run) throw new Error("Local delivery not found")
  return { stop: policyRevoked || Boolean(run.cancellationAt) || run.status !== "executing", status: run.status }
}

export async function startLocalTurn(userId: string, sessionId: string, raw: unknown) {
  const input = localTurnInput.parse(raw)
  const session = await ownedSession(userId, sessionId)
  if (executionHost(session.agent?.executionHost).kind === "desktop") throw new Error("This agent requires its selected computer controls, not local CLI chat")
  if (session.agent && restrictedCapabilities(session.agent.capabilities)) throw new Error("Local CLI cannot enforce agent permissions. Select a hosted chat model.")
  const binding = session.localWorkspaceBinding
  const workspaceId = binding && typeof binding === "object" && !Array.isArray(binding) && typeof binding.workspaceId === "string" ? binding.workspaceId : null
  if ((input.workspaceId ?? null) !== workspaceId) throw new Error("Reconnect this conversation’s selected workspace before starting local execution")
  const posted = await postSessionMessage({ userId, sessionId, content: input.content, clientMessageId: input.clientMessageId })
  if (!posted) throw new Error("Conversation not found")
  if (posted.replayed) return { replayed: true as const, runId: posted.runId }
  const token = crypto.randomUUID()
  const claim = await prisma.agentRun.updateMany({ where: { id: posted.runId, status: "queued", cancellationAt: null }, data: {
    status: "gathering_context", attempt: { increment: 1 }, executionLeaseExpiresAt: new Date(Date.now() + TURN_LEASE_MS),
    policySnapshot: { mode: "web_engineer", localClaimToken: token, execution: { host: "local-companion", model: input.model, workspaceId } },
  } })
  if (claim.count !== 1) throw new Error("Local delivery was already claimed or cancelled")
  const context = await buildTurnContext(userId, sessionId, posted.message.sequence, input.content, undefined, input.mode)
  const ready = await prisma.agentRun.updateMany({ where: { id: posted.runId, status: "gathering_context", cancellationAt: null, executionLeaseExpiresAt: { gt: new Date() } }, data: { status: "executing" } })
  if (ready.count !== 1) throw new Error("Local delivery expired or was cancelled")
  return {
    replayed: false as const, runId: posted.runId, token, message: posted.message,
    prompt: `${providerHandoffContext({ sessionId, identity: context.identity, history: context.history, workspace: workspaceId ? `Local companion workspace: ${workspaceId}. Use only this workspace.` : "Local companion execution without an attached workspace." })}\n\nMode: ${input.mode}. Do not execute workspace changes in this text-only chat.\n\nCurrent user request:\n${input.content}`,
  }
}

export async function finishLocalTurn(userId: string, sessionId: string, raw: unknown) {
  const input = localTurnResult.parse(raw)
  await ownedSession(userId, sessionId)
  return prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: {
      id: input.runId, agentSessionId: sessionId, status: "executing", executionLeaseExpiresAt: { gt: new Date() },
      policySnapshot: { path: ["localClaimToken"], equals: input.token },
      ...(input.completed ? { cancellationAt: null } : {}),
    }, data: { status: input.completed ? "completed" : "uncertain", executionLeaseExpiresAt: null, completedAt: new Date(), version: { increment: 1 } } })
    if (result.count !== 1) throw new Error("Local delivery expired or was already resolved. Refresh before continuing.")
    const sequence = await tx.agentSession.update({ where: { id: sessionId }, data: { nextSequence: { increment: 1 } }, select: { nextSequence: true } })
    const activity = await tx.agentActivity.create({ data: {
      agentSessionId: sessionId, runId: input.runId, sequence: sequence.nextSequence - 1,
      type: input.completed ? "response" : "error", status: input.completed ? "completed" : "uncertain",
      title: input.completed ? "Local agent" : "Review interrupted local work",
      body: input.completed ? input.body : `${UNCERTAIN_TURN_MESSAGE}${input.body ? `\n\nPartial local response:\n${input.body}` : ""}`,
    } })
    if (input.completed) await tx.agentSession.updateMany({ where: { id: sessionId, activeRunId: input.runId }, data: { activeRunId: null } })
    return { activity: { ...activity, sessionId, createdAt: activity.createdAt.toISOString() } }
  })
}
