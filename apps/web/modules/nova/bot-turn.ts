import type { AgentTurnInput } from "./providers/agent-turn"
import type { BotAgentSelection } from "./providers/bot-agent"
import type { BotWorkspaceRequest, BotWorkspaceResult } from "./bot-workspace"
import type { TurnStreamEvent } from "./sessions/turn"

/**
 * Phase 2 (docs/nova-bot-plan.md): headless Lane B runner for bot surfaces.
 * Resolves the installing user's connected coding agent and drives its
 * persistent provider session inside the Inngest run. The provider owns the
 * loop and conversation thread; Nova keeps the run record, activity feed,
 * durable interactions, and surface-delivery outbox. Returns null when no
 * agent is connected so the caller falls back to generateNovaResponse.
 *
 * All side-effecting dependencies are injectable so unit tests never load
 * prisma, the session managers, or the delivery pipeline.
 */

export type BotTurnInput = {
  runId: string
  agentSessionId: string
  surfaceId: string
  messageId: string
  signal?: AbortSignal
}

export type BotTurnContext = {
  userId: string | null
  /** Latest canonical user message — the provider thread carries history. */
  content: string
  /** Surface provider: slack | linear | github | ... */
  provider: string
  externalSurfaceId: string | null
  externalContainerId: string | null
  objective: string | null
  /** GitHub surface details for Phase 4 repo workspaces. */
  github?: {
    repository: string | null
    pullNumber: number | null
    installationId: number | null
  } | null
  /** Recent thread messages (Slack) appended to the turn context. */
  threadContext?: string | null
}

export type BotAgentRunner = (input: AgentTurnInput) => AsyncGenerator<TurnStreamEvent>

export type BotDeliverInput = {
  agentSessionId: string
  surfaceId: string
  runId: string
  type: "response" | "error"
  body: string
  data?: Record<string, unknown> | null
}

export type BotTurnDeps = {
  loadContext: (input: BotTurnInput) => Promise<BotTurnContext | null>
  resolveAgent: (userId: string) => Promise<BotAgentSelection | null>
  agentTurn: (provider: string) => Promise<BotAgentRunner | undefined>
  markExecuting: (runId: string) => Promise<void>
  deliver: (input: BotDeliverInput) => Promise<{ id: string }>
  /** Phase 4: clone/refresh the per-session repo workdir. Optional in tests. */
  provisionWorkspace?: (request: BotWorkspaceRequest) => Promise<BotWorkspaceResult | null>
}

export type BotTurnResult = {
  provider: string
  model: string | null
  activityId: string
  finishReason: string
}

const PROVIDER_LABELS: Record<string, string> = {
  "codex-agent": "Codex",
  "claude-code-agent": "Claude",
  "gemini-agent": "Gemini",
  "opencode-agent": "OpenCode",
  "droid-agent": "Droid",
  "cursor-agent": "Cursor",
  "devin-agent": "Devin",
}

function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider
}

function surfaceContextNote(context: BotTurnContext): string {
  const lines = [
    `You are Nova replying inside ${context.provider}. Your final message is posted verbatim to this conversation — write for that audience and skip meta-commentary.`,
  ]
  if (context.provider === "slack") {
    lines.push("This is a Slack thread; keep replies concise and use Slack mrkdwn.")
  } else if (context.provider === "github") {
    lines.push(`This is a GitHub thread${context.externalSurfaceId ? ` on ${context.externalSurfaceId}` : ""}; inspect the repository with your tools when the task needs it.`)
  } else if (context.provider === "linear") {
    lines.push(`This is a Linear agent session${context.externalContainerId ? ` on ${context.externalContainerId}` : ""}; keep updates brief and actionable.`)
  }
  if (context.threadContext) {
    lines.push("", context.threadContext)
  }
  return lines.join("\n")
}

function fallbackBody(provider: string, finishReason: string, lastError: string | null): string {
  const label = providerLabel(provider)
  if (lastError) return `${label} hit an error: ${lastError}`
  if (finishReason === "interrupted") {
    return `${label} turn was interrupted — the thread is preserved; send a message to resume.`
  }
  return `${label} returned an empty response.`
}

export async function runBotAgentTurn(
  input: BotTurnInput,
  deps: BotTurnDeps = defaultDeps,
): Promise<BotTurnResult | null> {
  const context = await deps.loadContext(input)
  if (!context?.userId) return null
  const content = context.content.trim()
  if (!content) return null

  const selection = await deps.resolveAgent(context.userId)
  if (!selection) return null
  const runner = await deps.agentTurn(selection.provider)
  if (!runner) return null

  await deps.markExecuting(input.runId)

  // Phase 4: GitHub surfaces get a persistent repo clone the agent can
  // fetch/push/PR from directly. Provisioning failures degrade to a
  // workspace-less turn rather than failing the run.
  let workspace: BotWorkspaceResult | null = null
  if (context.github?.repository && context.github.installationId && deps.provisionWorkspace) {
    workspace = await deps.provisionWorkspace({
      agentSessionId: input.agentSessionId,
      repository: context.github.repository,
      installationId: context.github.installationId,
      pullNumber: context.github.pullNumber,
    }).catch(() => null)
  }

  const contextNote = [
    surfaceContextNote(context),
    workspace
      ? `The repository is checked out at ${workspace.workdir} (${workspace.repository}${workspace.ref ? ` @ ${workspace.ref}` : ""}). git is authenticated for github.com — fetch, push, and open PRs with plain git; GH_TOKEN/GITHUB_TOKEN are set for \`gh\` API calls.`
      : null,
  ].filter(Boolean).join("\n")

  // The agent-turn generator persists streamed events itself; the last
  // response/error activity it yields is completeRun's terminal record,
  // whose body is the final reply (or failure/interruption notice).
  let completion: { type: string; body: string | null } | null = null
  let finishReason = "error"
  let lastError: string | null = null
  for await (const event of runner({
    userId: context.userId,
    sessionId: input.agentSessionId,
    runId: input.runId,
    surfaceId: input.surfaceId,
    content,
    model: selection.model,
    // GitHub surfaces get agent mode (repo work lands in Phase 4); chat
    // surfaces stay conversational.
    mode: context.provider === "github" ? "agent" : "chat",
    signal: input.signal,
    contextNote,
    cwd: workspace?.workdir,
  })) {
    if (
      event.type === "activity" &&
      (event.activity.type === "response" || event.activity.type === "error") &&
      event.activity.runId === input.runId
    ) {
      completion = event.activity
    } else if (event.type === "error") {
      lastError = event.message
    } else if (event.type === "finish") {
      finishReason = event.reason
    }
  }

  const failed = !completion || completion.type === "error" || finishReason === "error"
  const body = completion?.body?.trim() || fallbackBody(selection.provider, finishReason, lastError)
  const activity = await deps.deliver({
    agentSessionId: input.agentSessionId,
    surfaceId: input.surfaceId,
    runId: input.runId,
    type: failed ? "error" : "response",
    body,
    data: {
      lane: "bot-agent",
      provider: selection.provider,
      model: selection.model ?? null,
      finishReason,
      // PR surfaces deliver as pull_request_review (COMMENT) instead of an
      // issue comment — see delivery/service.ts githubReviewEvent.
      ...(context.github?.pullNumber ? { githubReview: { event: "COMMENT" } } : {}),
    },
  })
  return {
    provider: selection.provider,
    model: selection.model ?? null,
    activityId: activity.id,
    finishReason,
  }
}

async function loadBotTurnContext(input: BotTurnInput): Promise<BotTurnContext | null> {
  const prisma = (await import("@super/db")).default
  const [session, trigger, surface] = await Promise.all([
    prisma.agentSession.findUnique({
      where: { id: input.agentSessionId },
      select: {
        objective: true,
        organizationId: true,
        initiatorMembership: { select: { userId: true } },
      },
    }),
    prisma.agentSessionMessage.findFirst({
      where: { id: input.messageId, agentSessionId: input.agentSessionId },
      select: { content: true, originEventId: true },
    }),
    prisma.sessionSurface.findFirst({
      where: { id: input.surfaceId, agentSessionId: input.agentSessionId },
      select: {
        provider: true,
        externalSurfaceId: true,
        externalContainerId: true,
        installationId: true,
      },
    }),
  ])
  if (!trigger || !surface) return null

  const context: BotTurnContext = {
    userId: session?.initiatorMembership?.userId ?? null,
    content: trigger.content,
    provider: surface.provider,
    externalSurfaceId: surface.externalSurfaceId,
    externalContainerId: surface.externalContainerId,
    objective: session?.objective ?? null,
  }

  if (surface.provider === "github") {
    context.github = await loadGitHubSurfaceContext(prisma, {
      repository: surface.externalContainerId,
      externalSurfaceId: surface.externalSurfaceId,
      installationRowId: surface.installationId,
      originEventId: trigger.originEventId,
    })
  } else if (surface.provider === "slack" && session?.organizationId) {
    context.threadContext = await loadSlackThreadContext(prisma, {
      organizationId: session.organizationId,
      externalSurfaceId: surface.externalSurfaceId,
      installationRowId: surface.installationId,
    })
  }
  return context
}

/** Recent Slack thread replies for mid-thread mentions (Phase 5). */
async function loadSlackThreadContext(
  prisma: typeof import("@super/db").default,
  input: {
    organizationId: string
    externalSurfaceId: string | null
    installationRowId: string | null
  },
): Promise<string | null> {
  const separator = input.externalSurfaceId?.indexOf(":") ?? -1
  if (separator < 1 || !input.installationRowId) return null
  const channelId = input.externalSurfaceId!.slice(0, separator)
  const threadTimestamp = input.externalSurfaceId!.slice(separator + 1)
  if (!threadTimestamp) return null
  const installation = await prisma.externalInstallation.findUnique({
    where: { id: input.installationRowId },
    select: { credentialRef: true },
  })
  const { readConnectorCredential } = await import("./providers/installation-credentials")
  const { fetchSlackThreadContext } = await import("./providers/slack")
  const credential = await readConnectorCredential<{ accessToken?: string }>({
    organizationId: input.organizationId,
    provider: "slack",
    installationId: input.installationRowId,
    credentialRef: installation?.credentialRef ?? null,
  }).catch(() => null)
  if (!credential?.accessToken) return null
  return fetchSlackThreadContext({
    accessToken: credential.accessToken,
    channelId,
    threadTimestamp,
  }).catch(() => null)
}

async function loadGitHubSurfaceContext(
  prisma: typeof import("@super/db").default,
  input: {
    repository: string | null
    externalSurfaceId: string | null
    installationRowId: string | null
    originEventId: string | null
  },
): Promise<NonNullable<BotTurnContext["github"]>> {
  const repository = input.repository?.includes("/") ? input.repository : null
  const numberMatch = input.externalSurfaceId?.match(/#(\d+)$/)
  const surfaceNumber = numberMatch ? Number(numberMatch[1]) : null

  const [originEvent, installation] = await Promise.all([
    input.originEventId
      ? prisma.inboundEvent.findUnique({
          where: { id: input.originEventId },
          select: { payload: true },
        })
      : null,
    input.installationRowId
      ? prisma.externalInstallation.findUnique({
          where: { id: input.installationRowId },
          select: { config: true },
        })
      : null,
  ])

  const payload = originEvent?.payload
  const isPullRequest = Boolean(
    payload && typeof payload === "object" && !Array.isArray(payload)
    && (payload as Record<string, unknown>).isPullRequest === true,
  )
  const { githubInstallationId } = await import("./providers/github")
  return {
    repository,
    pullNumber: isPullRequest && surfaceNumber ? surfaceNumber : null,
    installationId: githubInstallationId(installation?.config),
  }
}

const defaultDeps: BotTurnDeps = {
  loadContext: loadBotTurnContext,
  resolveAgent: async (userId) =>
    (await import("./providers/bot-agent")).resolveBotAgentProvider(userId),
  agentTurn: async (provider) =>
    (await import("./providers/agent-turn")).agentTurnFor(provider),
  markExecuting: async (runId) => {
    const { transitionRun } = await import("./runs/service")
    await transitionRun(runId, "executing")
  },
  deliver: async (input) => {
    const { createResponseActivity } = await import("./delivery/service")
    return createResponseActivity(input)
  },
  provisionWorkspace: async (request) => {
    const { provisionBotWorkspace } = await import("./bot-workspace")
    return provisionBotWorkspace(request)
  },
}
