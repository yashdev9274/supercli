import prisma from "@super/db"

import type { TurnStreamEvent } from "../sessions/turn"
import { completeRun } from "../sessions/turn"
import { createAgentRequestHandler, registerAgentRequestHandler } from "./agent-interactions"
import type { CodexSessionEvent } from "./sessions/codex-app-server"

/**
 * Lane B (Part 2 / B1+B3): route a web turn through a persistent Codex
 * provider session instead of Nova's own agent loop. The provider owns its
 * loop and history; Nova owns the run record, activity feed, and gateway
 * tools injected via the session's MCP grant.
 */

export const CODEX_AGENT_PROVIDER = "codex-agent"
export const CLAUDE_AGENT_PROVIDER = "claude-code-agent"
export const GEMINI_AGENT_PROVIDER = "gemini-agent"
export const OPENCODE_AGENT_PROVIDER = "opencode-agent"
export const DROID_AGENT_PROVIDER = "droid-agent"
export const CURSOR_AGENT_PROVIDER = "cursor-agent"
export const DEVIN_AGENT_PROVIDER = "devin-agent"

export function isCodexAgentProvider(provider: string | null | undefined): boolean {
  return provider === CODEX_AGENT_PROVIDER
}

export function isClaudeAgentProvider(provider: string | null | undefined): boolean {
  return provider === CLAUDE_AGENT_PROVIDER
}

/**
 * Lane B provider registry: selection.provider → turn runner. Each entry
 * owns a persistent provider session (process, remote job, or API session)
 * while Nova keeps the run record, activity feed, interactions, and gateway.
 * Additional providers (OpenCode, Gemini, Cursor, Devin) plug in here once
 * their session protocol + server-side credentials exist.
 */
export const AGENT_TURN_PROVIDERS: Record<
  string,
  (input: AgentTurnInput) => AsyncGenerator<TurnStreamEvent>
> = {
  [CODEX_AGENT_PROVIDER]: runCodexAgentTurn,
  [CLAUDE_AGENT_PROVIDER]: runClaudeAgentTurn,
  [GEMINI_AGENT_PROVIDER]: runGeminiAgentTurn,
  [OPENCODE_AGENT_PROVIDER]: runOpencodeAgentTurn,
  [DROID_AGENT_PROVIDER]: runDroidAgentTurn,
  [CURSOR_AGENT_PROVIDER]: runCursorAgentTurn,
  [DEVIN_AGENT_PROVIDER]: runDevinAgentTurn,
}

export function agentTurnFor(provider: string | null | undefined) {
  return provider ? AGENT_TURN_PROVIDERS[provider] : undefined
}

export type AgentTurnInput = {
  userId: string
  sessionId: string
  runId: string
  surfaceId: string | null
  content: string
  model?: string
  effort?: string
  mode: string
  signal?: AbortSignal
  /** Pre-rendered reference/attachment context appended to the user turn. */
  contextNote?: string | null
  /** Working directory for local agent processes (bot repo workspaces). */
  cwd?: string
}

async function recordActivity(input: {
  sessionId: string
  surfaceId: string | null
  runId: string
  type: "action" | "tool_result" | "error"
  status: string
  title: string
  body: string | null
  harness: string
}) {
  return prisma.$transaction(async (tx) => {
    const sequence = await tx.agentSession.update({
      where: { id: input.sessionId },
      data: { nextSequence: { increment: 1 } },
      select: { nextSequence: true },
    })
    const activity = await tx.agentActivity.create({
      data: {
        agentSessionId: input.sessionId,
        surfaceId: input.surfaceId,
        runId: input.runId,
        sequence: sequence.nextSequence - 1,
        type: input.type,
        status: input.status,
        title: input.title.slice(0, 300),
        body: input.body?.slice(0, 12_000) ?? null,
        data: { harness: input.harness },
      },
      select: {
        id: true, sequence: true, type: true, status: true,
        title: true, body: true, createdAt: true, runId: true,
      },
    })
    return {
      id: activity.id,
      sessionId: input.sessionId,
      runId: activity.runId,
      sequence: activity.sequence,
      type: activity.type,
      status: activity.status,
      title: activity.title,
      body: activity.body,
      createdAt: activity.createdAt.toISOString(),
    }
  })
}

type AgentTurnCore = {
  /** Provider label used in user-facing fallback copy ("Codex", "Claude"). */
  label: string
  /** activity.data.harness tag. */
  harness: string
  /** Lazily import the wired session manager (keeps unit tests light). */
  manager: () => Promise<{
    turn: (
      sessionId: string,
      input: { content: string; model?: string; runId?: string; signal?: AbortSignal; cwd?: string },
      emit: (e: CodexSessionEvent) => void,
    ) => Promise<"completed" | "interrupted" | "failed">
  }>
  /** Register per-turn server-request handler; returns unregister. */
  register?: (input: AgentTurnInput, hooks: {
    onActivity: (activity: import("./agent-interactions").InteractionActivity) => void
  }) => () => void
}

async function* runProviderAgentTurn(input: AgentTurnInput, core: AgentTurnCore): AsyncGenerator<TurnStreamEvent> {
  const modelTag = `${core.harness}:${input.model?.trim() || "default"}`
  const modeNote = input.mode === "plan"
    ? "\n\n[Mode: PLAN — propose an approach and file touch list; do not apply changes.]"
    : input.mode === "chat"
      ? "\n\n[Mode: CHAT — answer briefly and conversationally.]"
      : ""
  const prompt = `${input.content}${input.contextNote ? `\n\n${input.contextNote}` : ""}${modeNote}`

  const queue: CodexSessionEvent[] = []
  let wake: (() => void) | null = null
  let settled = false
  const nudge = () => { const w = wake; wake = null; w?.() }
  // Provider approvals/questions become durable Nova interactions; the
  // decision arrives via the interactions route and unblocks the open turn.
  const unregister = core.register?.(input, {
    onActivity: (activity) => { queue.push({ type: "interaction", activity }); nudge() },
  }) ?? (() => undefined)
  const pending = core.manager()
    .then((manager) => manager.turn(input.sessionId, {
      content: prompt,
      model: input.model?.trim().slice(0, 200) || undefined,
      runId: input.runId,
      signal: input.signal,
      cwd: input.cwd,
    }, (event) => { queue.push(event); nudge() }))
    .then((reason) => { settled = true; nudge(); return reason })
    .catch((error: unknown) => { settled = true; nudge(); throw error })

  let text = ""
  let reason: "completed" | "interrupted" | "failed" = "failed"
  let turnError: unknown = null
  // Set once the run record reaches a terminal status; the finally below
  // resolves it as "interrupted" if the stream was closed early (client
  // disconnect) before the completion block ran.
  let runResolved = false
  try {
    for (;;) {
      while (queue.length > 0) {
        const event = queue.shift()!
        if (event.type === "text") {
          text += event.content
          yield { type: "text", content: event.content }
          continue
        }
        if (event.type === "status") {
          yield {
            type: "status",
            phase: event.phase,
            message: event.message,
            runId: input.runId,
            model: modelTag,
          }
          // B3: provider tool/approval activity lands in agentActivity so it
          // survives reloads and renders identically on every surface.
          if (event.phase === "tool" || event.phase === "tool-result" || event.phase === "approval") {
            const activity = await recordActivity({
              sessionId: input.sessionId,
              surfaceId: input.surfaceId,
              runId: input.runId,
              type: event.phase === "tool-result" ? "tool_result" : "action",
              status: event.phase === "approval" ? "denied" : "completed",
              title: event.phase === "approval" ? "Approval requested" : event.message.split("\n")[0]!.slice(0, 300),
              body: event.message,
              harness: core.harness,
            })
            yield { type: "activity", activity }
          }
          continue
        }
        if (event.type === "finish") reason = event.reason
        if (event.type === "interaction") {
          yield { type: "activity", activity: event.activity }
        }
      }
      if (settled) break
      await new Promise<void>((resolve) => { wake = resolve })
    }
    reason = await pending
  } catch (error) {
    turnError = error
  } finally {
    unregister()
  }

  const failure = turnError instanceof Error ? turnError.message : turnError ? String(turnError) : null
  // Provider death / user stop / client disconnect are interruptions — the
  // native thread persists and the next turn resumes it. Only real errors
  // (provider returned failed, empty completed turn, thrown error) fail.
  const interrupted = !failure && reason === "interrupted"
  const failed = Boolean(failure) || reason === "failed" || (!interrupted && !text.trim())
  const body = text.trim()
    || failure
    || (interrupted ? `${core.label} turn was interrupted — the thread is preserved; send a message to resume.` : `${core.label} returned an empty response.`)

  try {
    const completed = await completeRun({
      runId: input.runId,
      sessionId: input.sessionId,
      surfaceId: input.surfaceId ?? "",
      body,
      model: modelTag,
      failed,
      status: interrupted ? "interrupted" : undefined,
    })
    runResolved = true
    yield { type: "activity", activity: completed.activity }
    if (failed && failure) yield { type: "error", message: failure }
    yield {
      type: "finish",
      reason: interrupted ? "interrupted" : failed ? "error" : "stop",
      runId: input.runId,
      latestSequence: completed.latestSequence,
      model: modelTag,
    }
  } catch (persistError) {
    console.error("[nova/agent-turn] persist failure", persistError)
    yield { type: "error", message: failure ?? `${core.label} agent turn failed` }
    yield { type: "finish", reason: "error", runId: input.runId }
  } finally {
    if (!runResolved) {
      // The consumer went away before completion (disconnect/restart) — the
      // provider turn was interrupted with it. Leave a truthful terminal
      // status instead of a run stuck in "executing" forever.
      await completeRun({
        runId: input.runId,
        sessionId: input.sessionId,
        surfaceId: input.surfaceId ?? "",
        body: "Turn ended before the provider finished — the thread is preserved; send a message to resume.",
        model: modelTag,
        status: "interrupted",
      }).catch((error) => console.error("[nova/agent-turn] orphan resolve failed", error))
    }
  }
}

export async function* runCodexAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "Codex",
    harness: "codex-app-server",
    // Lazy: the wired manager pulls server-only codex/auth modules that unit
    // tests of the turn pipeline must not load.
    manager: async () => (await import("./sessions")).codexAgentSessionManager(),
    register: (turnInput, hooks) => registerAgentRequestHandler(turnInput.sessionId, createAgentRequestHandler({
      sessionId: turnInput.sessionId,
      runId: turnInput.runId,
      surfaceId: turnInput.surfaceId,
      signal: turnInput.signal,
      onActivity: hooks.onActivity,
    })),
  })
}

export async function* runClaudeAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "Claude",
    harness: "claude-stream-json",
    // Claude permission prompts arrive as control_request messages inside the
    // session manager and go straight to the durable approval queue — there
    // is no server→client request channel to register here.
    manager: async () => (await import("./sessions")).claudeAgentSessionManager(),
  })
}

export async function* runGeminiAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "Gemini",
    harness: "gemini-acp",
    manager: async () => (await import("./sessions")).geminiAgentSessionManager(),
  })
}

export async function* runOpencodeAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "OpenCode",
    harness: "opencode-acp",
    manager: async () => (await import("./sessions")).opencodeAgentSessionManager(),
  })
}

export async function* runDroidAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "Droid",
    harness: "droid-jsonrpc",
    manager: async () => (await import("./sessions")).droidAgentSessionManager(),
  })
}

export async function* runCursorAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "Cursor",
    harness: "cursor-cloud",
    manager: async () => (await import("./sessions")).cursorAgentSessionManager(),
  })
}

export async function* runDevinAgentTurn(input: AgentTurnInput): AsyncGenerator<TurnStreamEvent> {
  yield* runProviderAgentTurn(input, {
    label: "Devin",
    harness: "devin-api",
    manager: async () => (await import("./sessions")).devinAgentSessionManager(),
  })
}
