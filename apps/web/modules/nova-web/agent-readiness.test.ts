import { expect, test } from "bun:test"

import { agentReadiness } from "./agent-readiness"

const agent = { status: "active", provider: "ollama", model: "selected" }
const connections = { loading: false, states: { ollama: { connected: true, enabled: true, lastVerifiedAt: null, models: [{ id: "selected", label: "Selected" }] } } }
const codex = { loading: false, connected: false, error: null, models: [] as { id: string }[] }

test("enabled profiles are not claimed operationally ready without evidence", () => {
  expect(agentReadiness({ ...agent, provider: "supercode" }, connections, codex).label).toBe("Enabled")
  expect(agentReadiness({ ...agent, provider: "unknown" }, connections, codex).available).toBeNull()
  expect(agentReadiness(agent, { ...connections, loading: true }, codex).label).toBe("Checking connection")
  expect(agentReadiness({ ...agent, status: "archived" }, connections, codex).available).toBe(false)
})

test("provider disconnection, disablement and model removal require repair", () => {
  expect(agentReadiness(agent, connections, codex).label).toBe("Connection available")
  for (const patch of [{ connected: false }, { enabled: false }, { models: [] }]) {
    const states = { ollama: { ...connections.states.ollama, ...patch } }
    expect(agentReadiness(agent, { loading: false, states }, codex).available).toBe(false)
  }
})

test("Codex distinguishes stale lookup failures from connection/model availability", () => {
  const profile = { ...agent, provider: "codex" }
  expect(agentReadiness(profile, connections, codex).label).toBe("Connect model")
  expect(agentReadiness(profile, connections, { ...codex, connected: true, error: "network" }).label).toBe("Check connection")
  expect(agentReadiness(profile, connections, { ...codex, connected: true }).label).toBe("Select model")
  expect(agentReadiness(profile, connections, { ...codex, connected: true, models: [{ id: "selected" }] }).available).toBe(true)
})

test("unsupported bot permission and host combinations require repair before submission", () => {
  expect(agentReadiness({ ...agent, provider: "claude-code-agent", capabilities: { workspace: "read" } }, connections, codex).label).toBe("Update agent settings")
  expect(agentReadiness({ ...agent, provider: "local", capabilities: { memory: "none" } }, connections, codex).available).toBe(false)
  expect(agentReadiness({ ...agent, provider: "supercode", capabilities: { computer: "none" }, executionHost: { kind: "desktop", deviceId: "computer" } }, connections, codex).detail).toContain("Computer access is disabled")
  expect(agentReadiness({ ...agent, provider: "supercode", capabilities: { workspace: "read" } }, connections, codex).label).toBe("Enabled")
})
