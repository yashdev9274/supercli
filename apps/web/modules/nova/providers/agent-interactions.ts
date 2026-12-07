import prisma from "@super/db"

import { requestActivityDelivery } from "../delivery/service"
import { stableHash } from "../harness/durable"
import type { CodexServerRequest } from "./sessions/codex-app-server"

/**
 * Bridges Codex app-server server→client requests (approvals, user-input
 * questions) into Nova's durable interaction flow: a toolInvocation +
 * harness_interaction activity that the existing interactions route and
 * timeline UI decide. The provider turn stays open while the request pends —
 * codex simply waits for the JSON-RPC response, so the decision is mapped
 * back onto the provider's response schema without any journal replay.
 */

const INTERACTION_PREFIX = "nova-harness:agent:"
const MAX_QUESTIONS = 5
const INTERACTION_TTL_MS = 8 * 60 * 1000
const DECISION_POLL_MS = 1_200

export type InteractionActivity = {
  id: string
  sessionId: string
  runId: string | null
  sequence: number
  type: string
  status: string
  title: string | null
  body: string | null
  data: Record<string, unknown> | null
  createdAt: string
}

export type AgentRequestOutcome = {
  /** JSON-RPC result payload, or undefined to fall back to the default decline. */
  result?: unknown
}

type RegisteredHandler = (request: CodexServerRequest) => Promise<AgentRequestOutcome>

const handlers = new Map<string, RegisteredHandler>()

export function registerAgentRequestHandler(sessionId: string, handler: RegisteredHandler): () => void {
  handlers.set(sessionId, handler)
  return () => { if (handlers.get(sessionId) === handler) handlers.delete(sessionId) }
}

/** Manager-facing entrypoint (sessions/index.ts). Returns undefined → default decline. */
export async function dispatchAgentServerRequest(
  sessionId: string,
  request: CodexServerRequest,
): Promise<unknown> {
  const handler = handlers.get(sessionId)
  if (!handler) return undefined
  return (await handler(request)).result
}

const APPROVAL_METHODS = new Set([
  "item/commandExecution/requestApproval",
  "item/fileChange/requestApproval",
  "item/permissions/requestApproval",
])
const QUESTION_METHOD = "item/tool/requestUserInput"

const json = (value: unknown) => JSON.parse(JSON.stringify(value ?? null))

function sanitizeArgs(params: Record<string, unknown>): Record<string, unknown> {
  const clone = json(params) as Record<string, unknown>
  for (const key of ["command", "reason", "cwd"]) {
    if (typeof clone[key] === "string") clone[key] = clone[key].slice(0, 4_000)
  }
  if (JSON.stringify(clone).length > 200_000) {
    return { truncated: true, preview: JSON.stringify(clone).slice(0, 50_000) }
  }
  return clone
}

type CodexQuestion = {
  id?: string
  header?: string
  question?: string
  options?: Array<{ label?: string; description?: string } | string>
  isOther?: boolean
  isSecret?: boolean
}

function questionRows(params: Record<string, unknown>) {
  const raw = Array.isArray(params.questions) ? params.questions as CodexQuestion[] : []
  return raw.slice(0, MAX_QUESTIONS).map((entry, index) => ({
    id: typeof entry.id === "string" && entry.id ? entry.id : `q${index}`,
    question: String(entry.question ?? "Question").slice(0, 2_000),
    header: typeof entry.header === "string" ? entry.header.slice(0, 120) : undefined,
    options: (entry.options ?? []).slice(0, 12).map((option) =>
      typeof option === "string"
        ? { label: option.slice(0, 300) }
        : {
            label: String(option.label ?? "").slice(0, 300),
            ...(option.description ? { description: String(option.description).slice(0, 500) } : {}),
          },
    ).filter((option) => option.label),
  }))
}

/** Split the UI's joined answer back into codex's per-question string[]. */
function questionAnswers(question: ReturnType<typeof questionRows>[number], text: string): string[] {
  const labels = new Set(question.options.map((option) => option.label))
  if (labels.size > 1 && text.includes(", ")) {
    const parts = text.split(", ").map((part) => part.trim()).filter(Boolean)
    if (parts.length > 1 && parts.every((part) => labels.has(part))) return parts
  }
  return [text]
}

async function settleRunStatus(runId: string) {
  const pending = await prisma.toolInvocation.count({
    where: { runId, capability: { startsWith: INTERACTION_PREFIX }, status: "awaiting_input" },
  })
  if (pending === 0) {
    await prisma.agentRun.updateMany({
      where: { id: runId, status: "awaiting_input" },
      data: { status: "executing", version: { increment: 1 } },
    })
  }
}

async function createInteraction(input: {
  sessionId: string
  runId: string
  surfaceId: string | null
  request: CodexServerRequest
  kind: "approval" | "question"
  questions: ReturnType<typeof questionRows>
}): Promise<{ invocationId: string; normalizedArgsHash: string; activity: InteractionActivity | null; expiresAt: string }> {
  const { request } = input
  const capability = `${INTERACTION_PREFIX}${request.method}`
  // The interactions route validates answers.length against arguments.questions,
  // so store the same bounded question list the UI renders.
  const args = input.kind === "question"
    ? { questions: input.questions }
    : sanitizeArgs(request.params)
  const hash = stableHash({ name: request.method, args })
  const idempotencyKey = `agentreq:${input.sessionId}:${String(request.id)}`
  const expiresAt = new Date(Date.now() + INTERACTION_TTL_MS)

  const interaction = await prisma.$transaction(async (tx) => {
    const existing = await tx.toolInvocation.findUnique({ where: { idempotencyKey } })
    const invocation = existing ?? await tx.toolInvocation.create({
      data: {
        runId: input.runId,
        idempotencyKey,
        toolName: input.kind === "question" ? "question" : `approval:${request.method}`,
        capability,
        riskClass: input.kind === "approval" ? "write" : "read",
        normalizedArgsHash: hash,
        arguments: json(args),
        status: "awaiting_input",
      },
    })
    // A retried request rejoins the pending interaction; don't duplicate the card.
    if (existing) {
      return {
        invocationId: invocation.id,
        normalizedArgsHash: invocation.normalizedArgsHash,
        expiresAt: expiresAt.toISOString(),
        activity: null,
      }
    }

    const sequence = await tx.agentSession.update({
      where: { id: input.sessionId },
      data: { nextSequence: { increment: 1 } },
      select: { nextSequence: true },
    })
    const payload = input.kind === "question"
      ? {
          toolName: "question",
          args: {
            questions: input.questions.map(({ id: _id, ...rest }) => rest),
          },
        }
      : { toolName: request.method, args }
    const data = {
      invocationId: invocation.id,
      normalizedArgsHash: invocation.normalizedArgsHash,
      kind: input.kind,
      payload,
      expiresAt: expiresAt.toISOString(),
      lane: "agent-session",
      providerRequest: { id: request.id, method: request.method },
    }
    const activity = await tx.agentActivity.create({
      data: {
        agentSessionId: input.sessionId,
        surfaceId: input.surfaceId,
        runId: input.runId,
        sequence: sequence.nextSequence - 1,
        type: "harness_interaction",
        status: "pending",
        title: input.kind === "question" ? "Codex has a question" : "Approval required",
        body: typeof args.reason === "string"
          ? args.reason
          : typeof args.command === "string" ? String(args.command).slice(0, 500) : null,
        data: json(data),
      },
      select: {
        id: true, agentSessionId: true, runId: true, sequence: true,
        type: true, status: true, title: true, body: true, data: true, createdAt: true,
      },
    })
    await tx.agentRun.updateMany({
      where: { id: input.runId, status: { in: ["queued", "gathering_context", "planning", "executing", "delivering"] } },
      data: { status: "awaiting_input", version: { increment: 1 } },
    })
    return {
      invocationId: invocation.id,
      normalizedArgsHash: invocation.normalizedArgsHash,
      expiresAt: expiresAt.toISOString(),
      activity: {
        id: activity.id,
        sessionId: activity.agentSessionId,
        runId: activity.runId,
        sequence: activity.sequence,
        type: activity.type,
        status: activity.status,
        title: activity.title,
        body: activity.body,
        data: activity.data && typeof activity.data === "object" && !Array.isArray(activity.data)
          ? activity.data as Record<string, unknown>
          : null,
        createdAt: activity.createdAt.toISOString(),
      },
    }
  })

  // Bot surfaces can't render the interaction card — post the prompt so the
  // thread can answer with approve/deny (docs/nova-bot-plan.md Phase 3).
  if (interaction.activity && input.surfaceId) {
    await maybeDeliverSurfaceInteraction({
      agentSessionId: input.sessionId,
      surfaceId: input.surfaceId,
      activityId: interaction.activity.id,
    }).catch((error) => console.error("[nova/agent-interactions] surface delivery failed", error))
  }
  return interaction
}

/** Mirrors DELIVERY_PROVIDERS in ../delivery/service — kept local to avoid a cycle. */
const SURFACE_REPLY_PROVIDERS = new Set(["slack", "linear", "github"])

async function maybeDeliverSurfaceInteraction(input: {
  agentSessionId: string
  surfaceId: string
  activityId: string
}) {
  const surface = await prisma.sessionSurface.findUnique({
    where: { id: input.surfaceId },
    select: { provider: true, status: true, agentSessionId: true },
  })
  if (
    !surface ||
    surface.status !== "active" ||
    surface.agentSessionId !== input.agentSessionId ||
    !SURFACE_REPLY_PROVIDERS.has(surface.provider)
  ) return
  await requestActivityDelivery(input.activityId)
}

type PollResult =
  | { state: "approved" }
  | { state: "denied" }
  | { state: "answered"; answers: string[] }
  | { state: "expired" }
  | { state: "aborted" }

async function pollDecision(input: {
  invocationId: string
  runId: string
  kind: "approval" | "question"
  signal?: AbortSignal
  waitMs?: number
}): Promise<PollResult> {
  const deadline = Date.now() + Math.min(input.waitMs ?? INTERACTION_TTL_MS, INTERACTION_TTL_MS)
  for (;;) {
    if (input.signal?.aborted) return { state: "aborted" }
    const row = await prisma.toolInvocation.findUnique({
      where: { id: input.invocationId },
      select: { status: true, result: true },
    }).catch(() => null)
    if (row) {
      if (row.status === "approved") return { state: "approved" }
      if (row.status === "denied" || row.status === "failed") return { state: "denied" }
      if (row.status === "expired") return { state: "expired" }
      if (row.status === "completed") {
        const result = row.result as Record<string, unknown> | null
        if (input.kind === "question") {
          const answers = Array.isArray(result?.answers) ? result.answers as unknown[] : []
          return { state: "answered", answers: answers.map((answer) => String(answer ?? "").slice(0, 4_000)) }
        }
        return result?.denied === true ? { state: "denied" } : { state: "approved" }
      }
    }
    if (Date.now() >= deadline) return { state: "expired" }
    await new Promise((resolve) => setTimeout(resolve, DECISION_POLL_MS))
  }
}

function permissionsResponse(accepted: boolean, params: Record<string, unknown>): Record<string, unknown> {
  if (!accepted) return { permissions: {}, scope: "turn" }
  const requested = params.permissions && typeof params.permissions === "object"
    ? params.permissions as Record<string, unknown>
    : {}
  const granted: Record<string, unknown> = {}
  // Echo back only the permission buckets codex actually requested.
  for (const key of ["fileSystem", "network"]) {
    if (requested[key] !== undefined && requested[key] !== null) granted[key] = requested[key]
  }
  return { permissions: granted, scope: "turn" }
}

/**
 * Gateway-initiated user question (nova_session_ask). Reuses the same durable
 * interaction rows as provider requestUserInput, but is keyed deterministically
 * so a retried tool call rejoins the still-pending interaction instead of
 * duplicating it. Returns the user's answers, or throws on deny/expiry.
 */
export async function requestAgentUserAnswers(input: {
  sessionId: string
  runId: string
  surfaceId: string | null
  questions: Array<{ id: string; question: string; header?: string; options?: Array<{ label: string; description?: string }> }>
  signal?: AbortSignal
  /** How long to wait for a decision before returning unanswered. */
  waitMs?: number
}): Promise<{ answers: Record<string, string[]>; pending?: boolean }> {
  const questions = input.questions.slice(0, MAX_QUESTIONS).map((entry, index) => ({
    id: entry.id || `q${index}`,
    question: String(entry.question ?? "Question").slice(0, 2_000),
    header: entry.header?.slice(0, 120),
    options: (entry.options ?? []).slice(0, 12).map((option) => ({
      label: String(option.label ?? "").slice(0, 300),
      ...(option.description ? { description: String(option.description).slice(0, 500) } : {}),
    })).filter((option) => option.label),
  }))
  if (!questions.length) throw new Error("At least one question is required")

  const request: CodexServerRequest = {
    // Scoped to the run: retries rejoin the pending interaction, while a
    // later turn asking the same question creates a fresh one.
    id: `ask:${input.runId}:${stableHash(questions).slice(0, 16)}`,
    method: QUESTION_METHOD,
    params: { questions },
  }
  const interaction = await createInteraction({
    sessionId: input.sessionId,
    runId: input.runId,
    surfaceId: input.surfaceId,
    request,
    kind: "question",
    questions,
  })

  const deadline = Date.now() + Math.min(input.waitMs ?? INTERACTION_TTL_MS, INTERACTION_TTL_MS)
  for (;;) {
    if (input.signal?.aborted) throw new Error("Turn aborted")
    const row = await prisma.toolInvocation.findUnique({
      where: { id: interaction.invocationId },
      select: { status: true, result: true },
    }).catch(() => null)
    if (row?.status === "completed") {
      const result = row.result as Record<string, unknown> | null
      const list = Array.isArray(result?.answers) ? result.answers as unknown[] : []
      const answers: Record<string, string[]> = {}
      questions.forEach((question, index) => {
        answers[question.id] = questionAnswers(question, String(list[index] ?? "Skipped").slice(0, 4_000) || "Skipped")
      })
      void settleRunStatus(input.runId).catch(() => undefined)
      return { answers }
    }
    if (row && ["denied", "failed", "expired"].includes(row.status)) {
      void settleRunStatus(input.runId).catch(() => undefined)
      throw new Error(row.status === "expired" ? "The question expired before it was answered" : "The question was dismissed")
    }
    if (Date.now() >= deadline) return { answers: {}, pending: true }
    await new Promise((resolve) => setTimeout(resolve, DECISION_POLL_MS))
  }
}

/**
 * Generic approval gate for Nova-initiated actions (e.g. mutating connected-app
 * tools). Reuses the same durable interaction rows as provider approvals, so
 * agent-native approvals and Nova approvals share one queue and one UI card.
 * `key` must be deterministic per logical action so retries rejoin the
 * still-pending interaction instead of duplicating it.
 */
export async function requestAgentToolApproval(input: {
  sessionId: string
  runId: string
  surfaceId: string | null
  key: string
  /** Display name shown on the approval card (tool/method). */
  toolName: string
  args: Record<string, unknown>
  signal?: AbortSignal
  /** How long to block before reporting pending; capped at the interaction TTL. */
  waitMs?: number
  /** Called once when a new interaction card is created (not on dedup retries). */
  onActivity?: (activity: InteractionActivity) => void
}): Promise<{ approved: boolean; pending?: boolean }> {
  const request: CodexServerRequest = {
    id: `approval:${input.key}`,
    method: input.toolName,
    params: input.args,
  }
  const interaction = await createInteraction({
    sessionId: input.sessionId,
    runId: input.runId,
    surfaceId: input.surfaceId,
    request,
    kind: "approval",
    questions: [],
  })
  if (interaction.activity) input.onActivity?.(interaction.activity)

  const outcome = await pollDecision({
    invocationId: interaction.invocationId,
    runId: input.runId,
    kind: "approval",
    signal: input.signal,
    waitMs: input.waitMs,
  })
  void settleRunStatus(input.runId).catch(() => undefined)

  if (outcome.state === "approved") return { approved: true }
  if (outcome.state === "denied") return { approved: false }
  if (outcome.state === "aborted") {
    await prisma.toolInvocation.updateMany({
      where: { id: interaction.invocationId, status: "awaiting_input" },
      data: { status: "failed", error: "Turn aborted", completedAt: new Date() },
    }).catch(() => undefined)
    return { approved: false }
  }
  // Wait window elapsed. The interaction stays decidable until its expiresAt;
  // past that it can never be approved, so fail it and report non-pending.
  // createInteraction returns a fresh expiresAt on retries — the authoritative
  // deadline is the one stored on the interaction activity.
  const activityRow = await prisma.agentActivity.findFirst({
    where: { runId: input.runId, type: "harness_interaction", data: { path: ["invocationId"], equals: interaction.invocationId } },
    select: { data: true },
  }).catch(() => null)
  const storedExpiry = activityRow?.data && typeof activityRow.data === "object" && !Array.isArray(activityRow.data)
    ? Date.parse(String((activityRow.data as Record<string, unknown>).expiresAt))
    : NaN
  const expiresAt = Number.isFinite(storedExpiry) ? storedExpiry : Date.parse(interaction.expiresAt)
  if (expiresAt <= Date.now()) {
    await prisma.toolInvocation.updateMany({
      where: { id: interaction.invocationId, status: "awaiting_input" },
      data: { status: "failed", error: "Interaction expired", completedAt: new Date() },
    }).catch(() => undefined)
    return { approved: false }
  }
  return { approved: false, pending: true }
}

/**
 * Per-turn handler registered by runCodexAgentTurn. Decides which server
 * requests become Nova interactions and maps the outcome back to the
 * provider's response schema.
 */
export function createAgentRequestHandler(context: {
  sessionId: string
  runId: string
  surfaceId: string | null
  signal?: AbortSignal
  onActivity?: (activity: InteractionActivity) => void
}): RegisteredHandler {
  return async (request) => {
    const { method, params } = request

    // Dynamic client tools are never registered in the agent lane.
    if (method === "item/tool/call") {
      return { result: { success: false, errorMessage: "Dynamic tools are not available in Nova agent sessions" } }
    }
    // Attestation is an OpenAI-internal capability; decline cleanly.
    if (method === "attestation/generate") {
      return { result: {} }
    }
    // MCP elicitation schemas are arbitrary JSON; our gateway never elicits.
    if (method === "mcpServer/elicitation/request") {
      return { result: { action: "decline" } }
    }

    const isApproval = APPROVAL_METHODS.has(method)
    const isQuestion = method === QUESTION_METHOD
    if (!isApproval && !isQuestion) return { result: undefined }

    const questions = isQuestion ? questionRows(params) : []
    const interaction = await createInteraction({
      sessionId: context.sessionId,
      runId: context.runId,
      surfaceId: context.surfaceId,
      request,
      kind: isQuestion ? "question" : "approval",
      questions,
    })
    if (interaction.activity) context.onActivity?.(interaction.activity)

    const outcome = await pollDecision({
      invocationId: interaction.invocationId,
      runId: context.runId,
      kind: isQuestion ? "question" : "approval",
      signal: context.signal,
    })

    void settleRunStatus(context.runId).catch(() => undefined)
    if (outcome.state === "expired" || outcome.state === "aborted") {
      await prisma.toolInvocation.updateMany({
        where: { id: interaction.invocationId, status: "awaiting_input" },
        data: {
          status: "failed",
          error: outcome.state === "aborted" ? "Turn aborted" : "Interaction expired",
          completedAt: new Date(),
        },
      }).catch(() => undefined)
    }

    if (isQuestion) {
      const answers = outcome.state === "answered"
        ? outcome.answers
        : questions.map(() => "Skipped")
      const map: Record<string, { answers: string[] }> = {}
      questions.forEach((question, index) => {
        const text = (answers[index] ?? "Skipped").slice(0, 4_000) || "Skipped"
        map[question.id] = { answers: questionAnswers(question, text) }
      })
      return { result: { answers: map } }
    }

    const accepted = outcome.state === "approved"
    if (method === "item/permissions/requestApproval") {
      return { result: permissionsResponse(accepted, params) }
    }
    return { result: { decision: accepted ? "accept" : "decline" } }
  }
}
