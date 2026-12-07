import { describe, expect, test } from "bun:test"

import {
  runBotAgentTurn,
  type BotAgentRunner,
  type BotDeliverInput,
  type BotTurnContext,
  type BotTurnDeps,
  type BotTurnInput,
} from "./bot-turn"
import type { AgentTurnInput } from "./providers/agent-turn"
import type { TurnStreamEvent } from "./sessions/turn"

const INPUT: BotTurnInput = {
  runId: "run-1",
  agentSessionId: "session-1",
  surfaceId: "surface-1",
  messageId: "message-1",
}

const CONTEXT: BotTurnContext = {
  userId: "user-1",
  content: "fix the flaky test",
  provider: "slack",
  externalSurfaceId: "C123:1700000000.000100",
  externalContainerId: null,
  objective: "Nova conversation from slack",
}

function deps(overrides: Partial<BotTurnDeps> = {}): BotTurnDeps & {
  delivered: BotDeliverInput[]
  executed: string[]
} {
  const delivered: BotDeliverInput[] = []
  const executed: string[] = []
  return {
    delivered,
    executed,
    loadContext: async () => CONTEXT,
    resolveAgent: async () => ({ provider: "codex-agent" }),
    agentTurn: async () => undefined,
    markExecuting: async (runId) => { executed.push(runId) },
    deliver: async (input) => {
      delivered.push(input)
      return { id: "activity-1" }
    },
    ...overrides,
  }
}

function runner(events: TurnStreamEvent[]): BotAgentRunner {
  return async function* () {
    for (const event of events) yield event
  }
}

const completionActivity = {
  id: "act-9",
  sessionId: "session-1",
  runId: "run-1",
  sequence: 7,
  type: "response",
  status: "completed",
  title: "Nova",
  body: "Done — pushed the fix.",
  createdAt: new Date().toISOString(),
}

describe("runBotAgentTurn", () => {
  test("returns null without a session user", async () => {
    const d = deps({ loadContext: async () => ({ ...CONTEXT, userId: null }) })
    expect(await runBotAgentTurn(INPUT, d)).toBeNull()
    expect(d.delivered).toHaveLength(0)
  })

  test("returns null when no agent is connected", async () => {
    const d = deps({ resolveAgent: async () => null })
    expect(await runBotAgentTurn(INPUT, d)).toBeNull()
    expect(d.executed).toHaveLength(0)
  })

  test("returns null when the provider has no turn runner", async () => {
    const d = deps({ agentTurn: async () => undefined })
    expect(await runBotAgentTurn(INPUT, d)).toBeNull()
    expect(d.executed).toHaveLength(0)
  })

  test("drives the agent turn and delivers the completion activity", async () => {
    const d = deps({
      agentTurn: async () => runner([
        { type: "text", content: "Done" },
        { type: "activity", activity: completionActivity },
        { type: "finish", reason: "stop", runId: "run-1" },
      ]),
    })
    const result = await runBotAgentTurn(INPUT, d)
    expect(result).toEqual({
      provider: "codex-agent",
      model: null,
      activityId: "activity-1",
      finishReason: "stop",
    })
    expect(d.executed).toEqual(["run-1"])
    expect(d.delivered).toHaveLength(1)
    expect(d.delivered[0]).toMatchObject({
      agentSessionId: "session-1",
      surfaceId: "surface-1",
      runId: "run-1",
      type: "response",
      body: "Done — pushed the fix.",
    })
  })

  test("delivers error type when the turn fails", async () => {
    const d = deps({
      agentTurn: async () => runner([
        {
          type: "activity",
          activity: { ...completionActivity, type: "error", body: "Codex exploded" },
        },
        { type: "finish", reason: "error", runId: "run-1" },
      ]),
    })
    const result = await runBotAgentTurn(INPUT, d)
    expect(result?.finishReason).toBe("error")
    expect(d.delivered[0]).toMatchObject({ type: "error", body: "Codex exploded" })
  })

  test("falls back to a synthetic body when no completion activity arrives", async () => {
    const d = deps({
      agentTurn: async () => runner([
        { type: "finish", reason: "interrupted", runId: "run-1" },
      ]),
    })
    const result = await runBotAgentTurn(INPUT, d)
    expect(result?.finishReason).toBe("interrupted")
    expect(d.delivered[0]?.type).toBe("error")
    expect(d.delivered[0]?.body).toContain("interrupted")
  })

  test("passes surface context and chat mode to the runner", async () => {
    const seen: AgentTurnInput[] = []
    const d = deps({
      agentTurn: async () => async function* (turnInput: AgentTurnInput) {
        seen.push(turnInput)
        yield { type: "finish", reason: "stop" } satisfies TurnStreamEvent
      },
    })
    await runBotAgentTurn(INPUT, d)
    const turnInput = seen[0]!
    expect(turnInput).toMatchObject({
      userId: "user-1",
      sessionId: "session-1",
      runId: "run-1",
      surfaceId: "surface-1",
      content: "fix the flaky test",
      mode: "chat",
    })
    expect(turnInput.contextNote).toContain("slack")
  })

  test("github surfaces run in agent mode", async () => {
    const seenModes: string[] = []
    const d = deps({
      loadContext: async () => ({ ...CONTEXT, provider: "github" }),
      agentTurn: async () => async function* (turnInput: AgentTurnInput) {
        if (turnInput.mode) seenModes.push(turnInput.mode)
        yield { type: "finish", reason: "stop" } satisfies TurnStreamEvent
      },
    })
    await runBotAgentTurn(INPUT, d)
    expect(seenModes[0]).toBe("agent")
  })

  test("provisions a repo workspace and passes cwd to the runner", async () => {
    const seen: AgentTurnInput[] = []
    const provisioned: unknown[] = []
    const d = deps({
      loadContext: async () => ({
        ...CONTEXT,
        provider: "github",
        github: { repository: "acme/widgets", pullNumber: 7, installationId: 42 },
      }),
      provisionWorkspace: async (request) => {
        provisioned.push(request)
        return { workdir: "/ws/session-1", repository: "acme/widgets", ref: "abc123" }
      },
      agentTurn: async () => async function* (turnInput: AgentTurnInput) {
        seen.push(turnInput)
        yield { type: "finish", reason: "stop" } satisfies TurnStreamEvent
      },
    })
    await runBotAgentTurn(INPUT, d)
    expect(provisioned).toEqual([{
      agentSessionId: "session-1",
      repository: "acme/widgets",
      installationId: 42,
      pullNumber: 7,
    }])
    expect(seen[0]?.cwd).toBe("/ws/session-1")
    expect(seen[0]?.contextNote).toContain("/ws/session-1")
  })

  test("includes thread context in the turn note", async () => {
    const seen: AgentTurnInput[] = []
    const d = deps({
      loadContext: async () => ({
        ...CONTEXT,
        threadContext: "Recent Slack thread context:\n- U1: earlier message",
      }),
      agentTurn: async () => async function* (turnInput: AgentTurnInput) {
        seen.push(turnInput)
        yield { type: "finish", reason: "stop" } satisfies TurnStreamEvent
      },
    })
    await runBotAgentTurn(INPUT, d)
    expect(seen[0]?.contextNote).toContain("earlier message")
  })

  test("marks PR replies for review submission", async () => {
    const d = deps({
      loadContext: async () => ({
        ...CONTEXT,
        provider: "github",
        github: { repository: "acme/widgets", pullNumber: 7, installationId: 42 },
      }),
      agentTurn: async () => runner([
        { type: "activity", activity: completionActivity },
        { type: "finish", reason: "stop", runId: "run-1" },
      ]),
    })
    await runBotAgentTurn(INPUT, d)
    expect(d.delivered[0]?.data).toMatchObject({
      githubReview: { event: "COMMENT" },
    })
  })

  test("does not mark issue replies for review submission", async () => {
    const d = deps({
      loadContext: async () => ({
        ...CONTEXT,
        provider: "github",
        github: { repository: "acme/widgets", pullNumber: null, installationId: 42 },
      }),
      agentTurn: async () => runner([
        { type: "activity", activity: completionActivity },
        { type: "finish", reason: "stop", runId: "run-1" },
      ]),
    })
    await runBotAgentTurn(INPUT, d)
    expect(d.delivered[0]?.data).not.toHaveProperty("githubReview")
  })

  test("runs without cwd when provisioning fails", async () => {
    const seen: AgentTurnInput[] = []
    const d = deps({
      loadContext: async () => ({
        ...CONTEXT,
        provider: "github",
        github: { repository: "acme/widgets", pullNumber: null, installationId: 42 },
      }),
      provisionWorkspace: async () => { throw new Error("clone failed") },
      agentTurn: async () => async function* (turnInput: AgentTurnInput) {
        seen.push(turnInput)
        yield { type: "finish", reason: "stop" } satisfies TurnStreamEvent
      },
    })
    await runBotAgentTurn(INPUT, d)
    expect(seen[0]?.cwd).toBeUndefined()
  })
})
