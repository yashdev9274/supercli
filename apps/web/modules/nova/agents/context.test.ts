import { expect, test } from "bun:test"

import { agentContext, sandboxSystemPrompt } from "./context"
import { routineMessages } from "../routines/prompt"

const agent = { name: "Evidence Reviewer", description: "Reviews research", instructions: "Cite evidence. Keep reports short." }
const memories = ["User prefers primary sources"]

test("chat, sandbox and routine retain the same profile and memory", () => {
  const identity = agentContext(agent, memories)
  const prompts = [identity, sandboxSystemPrompt(identity, "owner/repo", "Be thorough"), routineMessages(agent, "Review results", memories, "xhigh")[0]!.content]
  for (const prompt of prompts) {
    expect(prompt).toContain(agent.name)
    expect(prompt).toContain(agent.description)
    expect(prompt).toContain(agent.instructions)
    expect(prompt).toContain(memories[0]!)
  }
  expect(prompts[1]).toContain("No push or PR publication is available")
  expect(prompts[1]).not.toContain("path=relative/path")
  expect(prompts[2]).toContain("effort preference: xhigh")
})

test("default Nova context remains available and profiles do not leak between calls", () => {
  agentContext(agent, memories)
  const other = agentContext({ name: "Planner", instructions: "Make itineraries" })
  expect(other).not.toContain(agent.name)
  expect(other).not.toContain(memories[0]!)
  expect(agentContext()).toBe("You are Nova, Supercode's AI software engineer.")
})
