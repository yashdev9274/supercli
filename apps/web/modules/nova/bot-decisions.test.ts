import { describe, expect, test } from "bun:test"

import { matchSurfaceDecision, type PendingSurfaceDecision } from "./bot-decisions"

const AGENT_APPROVAL: PendingSurfaceDecision = {
  kind: "agent",
  interaction: "approval",
  runId: "run-1",
  invocationId: "inv-1",
  hash: "abc",
  questionCount: 0,
}

const AGENT_QUESTION: PendingSurfaceDecision = {
  kind: "agent",
  interaction: "question",
  runId: "run-1",
  invocationId: "inv-2",
  hash: "def",
  questionCount: 1,
}

const AGENT_MULTI_QUESTION: PendingSurfaceDecision = {
  ...AGENT_QUESTION,
  questionCount: 3,
}

const MUTATION_APPROVAL: PendingSurfaceDecision = {
  kind: "mutation",
  approvalId: "appr-1",
  runId: "run-2",
  toolInvocationId: "inv-3",
  capability: "slack.reply",
  normalizedArgsHash: "ghi",
}

describe("matchSurfaceDecision", () => {
  test("maps approve variants for agent approvals", () => {
    for (const text of ["approve", "Approve", "approved", "yes", "y"]) {
      expect(matchSurfaceDecision(AGENT_APPROVAL, text)).toEqual({ type: "approve" })
    }
  })

  test("maps deny variants for agent approvals", () => {
    for (const text of ["deny", "Denied", "no", "n", "reject"]) {
      expect(matchSurfaceDecision(AGENT_APPROVAL, text)).toEqual({ type: "deny" })
    }
  })

  test("ignores unrelated text for approvals", () => {
    expect(matchSurfaceDecision(AGENT_APPROVAL, "what does this do?")).toBeNull()
    expect(matchSurfaceDecision(AGENT_APPROVAL, "I approve of this plan")).toBeNull()
    expect(matchSurfaceDecision(AGENT_APPROVAL, "")).toBeNull()
  })

  test("single agent question takes any text as the answer", () => {
    expect(matchSurfaceDecision(AGENT_QUESTION, "use the staging branch")).toEqual({
      type: "answer",
      answers: ["use the staging branch"],
    })
  })

  test("multi-question prompts are not intercepted", () => {
    expect(matchSurfaceDecision(AGENT_MULTI_QUESTION, "answer one")).toBeNull()
  })

  test("mutation approvals accept approve/deny", () => {
    expect(matchSurfaceDecision(MUTATION_APPROVAL, "approve")).toEqual({ type: "approve" })
    expect(matchSurfaceDecision(MUTATION_APPROVAL, "deny")).toEqual({ type: "deny" })
    expect(matchSurfaceDecision(MUTATION_APPROVAL, "maybe later")).toBeNull()
  })
})
