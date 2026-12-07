import prisma from "@super/db"

import { decideApproval } from "./approvals/service"
import { decideHarnessInteraction } from "./harness/durable-store"

/**
 * Phase 3 (docs/nova-bot-plan.md): route surface replies like "approve" /
 * "deny" to the session's pending interaction instead of starting a new run.
 * Two pending shapes exist:
 *
 * - agent interactions: ToolInvocation(awaiting_input) created by
 *   providers/agent-interactions for provider approvals/questions
 * - mutation approvals: ApprovalRequest(pending) from the LLM
 *   mutation_proposal path
 *
 * Decisions are applied as the session initiator — the member who installed
 * the connector — since surface senders are external identities.
 */

const AGENT_INTERACTION_PREFIX = "nova-harness:agent:"

export type PendingSurfaceDecision =
  | {
      kind: "agent"
      interaction: "approval" | "question"
      runId: string
      invocationId: string
      hash: string
      questionCount: number
    }
  | {
      kind: "mutation"
      approvalId: string
      runId: string
      toolInvocationId: string | null
      capability: string
      normalizedArgsHash: string
    }

export type SurfaceDecisionMatch =
  | { type: "approve" | "deny" }
  | { type: "answer"; answers: string[] }

const APPROVE_RE = /^(approve|approved|yes|y)\b/i
const DENY_RE = /^(deny|denied|no|n|reject|cancel)\b/i

/** Map inbound surface text to a decision for the pending interaction. */
export function matchSurfaceDecision(
  pending: PendingSurfaceDecision,
  text: string,
): SurfaceDecisionMatch | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (pending.kind === "agent" && pending.interaction === "question") {
    // Free-text answers only map cleanly onto a single question.
    return pending.questionCount === 1 ? { type: "answer", answers: [trimmed] } : null
  }
  if (APPROVE_RE.test(trimmed)) return { type: "approve" }
  if (DENY_RE.test(trimmed)) return { type: "deny" }
  return null
}

/** Latest pending interaction/approval for a surface session, if any. */
export async function findPendingSurfaceDecision(
  agentSessionId: string,
): Promise<PendingSurfaceDecision | null> {
  const [invocation, approval] = await Promise.all([
    prisma.toolInvocation.findFirst({
      where: {
        status: "awaiting_input",
        capability: { startsWith: AGENT_INTERACTION_PREFIX },
        run: { agentSessionId },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        runId: true,
        normalizedArgsHash: true,
        toolName: true,
        arguments: true,
      },
    }),
    prisma.approvalRequest.findFirst({
      where: {
        status: "pending",
        expiresAt: { gt: new Date() },
        run: { agentSessionId, status: "awaiting_approval" },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        runId: true,
        toolInvocationId: true,
        capability: true,
        normalizedArgsHash: true,
      },
    }),
  ])

  if (invocation) {
    const args = invocation.arguments && typeof invocation.arguments === "object" && !Array.isArray(invocation.arguments)
      ? invocation.arguments as Record<string, unknown>
      : {}
    const questions = Array.isArray(args.questions) ? args.questions : []
    return {
      kind: "agent",
      interaction: invocation.toolName === "question" ? "question" : "approval",
      runId: invocation.runId,
      invocationId: invocation.id,
      hash: invocation.normalizedArgsHash,
      questionCount: questions.length,
    }
  }
  if (approval) {
    return {
      kind: "mutation",
      approvalId: approval.id,
      runId: approval.runId,
      toolInvocationId: approval.toolInvocationId,
      capability: approval.capability,
      normalizedArgsHash: approval.normalizedArgsHash,
    }
  }
  return null
}

/**
 * Apply a matched decision. Returns a short confirmation to post back to the
 * surface, or null when the continuation's own response will speak (answers).
 */
export async function applySurfaceDecision(input: {
  userId: string
  sessionId: string
  pending: PendingSurfaceDecision
  match: SurfaceDecisionMatch
}): Promise<string | null> {
  const { pending, match, userId, sessionId } = input
  if (pending.kind === "agent") {
    if (match.type === "answer") {
      await decideHarnessInteraction({
        userId,
        sessionId,
        runId: pending.runId,
        invocationId: pending.invocationId,
        hash: pending.hash,
        decision: "answer",
        answers: match.answers,
      })
      return null
    }
    await decideHarnessInteraction({
      userId,
      sessionId,
      runId: pending.runId,
      invocationId: pending.invocationId,
      hash: pending.hash,
      decision: match.type,
    })
    return match.type === "approve" ? "Approved — continuing." : "Denied — I won't proceed with that."
  }

  await decideApproval({
    userId,
    approvalId: pending.approvalId,
    decision: {
      decision: match.type === "approve" ? "approved" : "denied",
      sessionId,
      runId: pending.runId,
      toolInvocationId: pending.toolInvocationId,
      capability: pending.capability,
      normalizedArgsHash: pending.normalizedArgsHash,
    },
  })
  return match.type === "approve" ? "Approved — running it now." : "Denied — I won't proceed with that."
}
