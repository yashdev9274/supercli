import { expect, test } from "bun:test"

import { responsePolicy } from "./response-policy"

test("the reported public lookup gets a small research budget even in Agent mode", () => {
  const policy = responsePolicy("web search about concentrateai llm provider", "agent")
  expect(policy.publicLookup).toBe(true)
  expect(policy.kind).toBe("quick")
  expect(policy.rounds).toBe(3)
  expect(policy.toolCalls).toBe(4)
})

test("explicit detailed research keeps room to investigate", () => {
  const policy = responsePolicy("Research ConcentrateAI with comprehensive due diligence", "chat")
  expect(policy.kind).toBe("research")
  expect(policy.rounds).toBeGreaterThan(3)
})

test("explicit delegation is not treated as a routine lookup", () => {
  expect(responsePolicy("Research the provider with parallel agents", "chat").kind).toBe("research")
  expect(responsePolicy("Delegate this investigation to subagents", "chat").kind).toBe("task")
})

test("private connected-app queries and file context keep their discovery", () => {
  for (const message of ["Look up our latest PR", "Research the bug in my repository", "Search the web for the errors in our Slack", "web search about gateways\n<nova_local_files>source</nova_local_files>"]) {
    expect(responsePolicy(message, "chat").publicLookup).toBe(false)
  }
})

test("implementation and attached-code tasks retain their working budget", () => {
  for (const message of ["Fix authentication and add regression coverage", "Research the API and implement the integration", "Explain this bug\n<nova_local_files>code</nova_local_files>"]) {
    const policy = responsePolicy(message, "agent")
    expect(policy.kind).toBe("task")
    expect(policy.rounds).toBe(30)
  }
})

test("quoted code does not opt a simple question into deep research", () => {
  expect(responsePolicy("Explain this word\n```\ncomprehensive deep research\n```", "chat").kind).toBe("quick")
})
