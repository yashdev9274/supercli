import { afterAll, beforeEach, expect, mock, test } from "bun:test"
const oldFlag = process.env.NOVA_AGENT_BACKGROUND_ENABLED
let memberStatus = "active", agentStatus = "active", owner = "alice", host: unknown = { kind: "cloud" }, status = "queued"
let cancelled = false, providerFails = false, ready = true, localBinding = false, executions = 0
let prepared = 0
const updates: any[] = []
const db = { agentRun: {
  findFirst: async () => cancelled || !["queued", "awaiting_input"].includes(status) ? null : ({ id: "task", status, agentSessionId: "thread", agentSession: { organizationId: "org", agent: { status: agentStatus, ownerUserId: owner, organizationId: "org", executionHost: host, effort: "high" }, initiatorMembership: { status: memberStatus, userId: "alice", user: { email: "alice@example.invalid" } } } }),
  updateMany: async (query: any) => { updates.push(query); return { count: 1 } },
} }
mock.module("@super/db", () => ({ default: db }))
mock.module("../../sessions/service", () => ({ readQueuedDelivery: async () => ({ content: "Bound request", provider: "supercode", model: "bound-model", mode: "chat" }) }))
mock.module("../../routines/missed-task", () => ({ expireMissedRoutineTasks: async () => 0 }))
mock.module("../../harness/durable-store", () => ({ resumeHarnessInput: async () => { if (!ready) throw new Error("Pending"); return { content: "Bound request", provider: "supercode", model: "bound-model" } } }))
mock.module("../../local-projects/worktree-binding", () => ({ getLocalWorktreeBinding: async () => localBinding ? {} : null }))
mock.module("../../harness/auth", () => ({ ensureHarnessToken: async () => ({ token: "secret" }) }))
mock.module("../../providers/agent-turn", () => ({ agentTurnFor: () => null }))
mock.module("../../routines/inference", () => ({ routineInference: async (_user: string, input: any) => { prepared++; expect(input.model).toBe("bound-model"); if (providerFails) throw new Error("Disconnected"); return { provider: input.provider, model: input.model } } }))
mock.module("../../sessions/turn", () => ({ runWebTurn: async function* (input: any) { executions++; expect(input.requireCompleteResult).toBe(true); expect(input.signal.aborted).toBe(false); expect(input.deliveryRunId ?? input.resumeRunId).toBe("task"); yield { type: "status", runId: "task", message: "Researching" }; yield { type: "finish", reason: "stop" } } }))
const { executeAgentTask } = await import("./worker")
beforeEach(() => { process.env.NOVA_AGENT_BACKGROUND_ENABLED = "1"; memberStatus = agentStatus = "active"; owner = "alice"; host = { kind: "cloud" }; status = "queued"; cancelled = providerFails = localBinding = false; ready = true; executions = prepared = 0; updates.length = 0 })
afterAll(() => { if (oldFlag === undefined) delete process.env.NOVA_AGENT_BACKGROUND_ENABLED; else process.env.NOVA_AGENT_BACKGROUND_ENABLED = oldFlag })
test("background execution uses the admitted model and persists progress without a client signal", async () => {
  await executeAgentTask("task")
  expect(executions).toBe(1)
  expect(updates[0].data).toMatchObject({ progressSummary: "Researching", waitingReason: null })
})
test("cancellation, terminal receipts and disabled rollout never enter inference", async () => {
  cancelled = true; await executeAgentTask("task")
  cancelled = false; status = "completed"; await executeAgentTask("task")
  status = "queued"; process.env.NOVA_AGENT_BACKGROUND_ENABLED = "0"; await executeAgentTask("task")
  expect(prepared).toBe(0)
})
test("owner, active membership and active profile are checked before runtime setup", async () => {
  owner = "mallory"; await executeAgentTask("task")
  owner = "alice"; memberStatus = "removed"; await executeAgentTask("task")
  memberStatus = "active"; agentStatus = "archived"; await executeAgentTask("task")
  expect(prepared).toBe(0)
})
test("desktop and local workspace tasks wait without cloud substitution", async () => {
  host = { kind: "desktop", deviceId: "mac" }; await executeAgentTask("task")
  host = { kind: "cloud" }; localBinding = true; await executeAgentTask("task")
  expect(prepared).toBe(0)
  expect(updates.at(-1).data.nextAction).toContain("authorized computer")
})
test("provider outages retain queued work with an actionable reason", async () => {
  providerFails = true; await executeAgentTask("task")
  expect(executions).toBe(0)
  expect(updates[0].where.status.in).toEqual(["queued", "awaiting_input"])
  expect(updates[0].data.nextAction).toContain("Models settings")
})
test("approval waits resume only after every bound decision is resolved", async () => {
  status = "awaiting_input"; ready = false; await executeAgentTask("task")
  expect(executions).toBe(0)
  ready = true; await executeAgentTask("task")
  expect(executions).toBe(1)
})
