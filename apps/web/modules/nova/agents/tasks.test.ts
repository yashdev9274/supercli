import { expect, mock, test } from "bun:test"
let owned = true
let reads = 0
const queries: unknown[] = []
mock.module("./service", () => ({ getAgent: async () => { if (!owned) throw new Error("Agent not found"); return { id: "agent" } } }))
mock.module("../sessions/recovery", () => ({ reconcileTurnClaims: async (...args: unknown[]) => { queries.push(args); return 0 } }))
mock.module("../routines/lifecycle", () => ({ reconcileRoutineClaims: async (...args: unknown[]) => { queries.push(args); return 0 } }))
mock.module("@super/db", () => ({ default: {
  agentRun: { findMany: async (query: unknown) => { reads++; queries.push(query); return [{ id: "chat", status: "uncertain", agentSessionId: "thread", createdAt: new Date(), agentSession: { objective: "Task" } }] } },
  novaAgentRoutineRun: { findMany: async () => { reads++; return [{ id: "routine", status: "queued", reason: "Waiting for cloud host", agentSessionId: null, createdAt: new Date(), routine: { name: "Brief" } }] } },
} }))
const { listAgentTasks } = await import("./tasks")

test("inbox exposes durable work/hold state only after owner authorization", async () => {
  const tasks = await listAgentTasks("alice", "agent")
  expect(tasks).toHaveLength(2)
  expect(tasks.find((task) => task.id === "routine")).toMatchObject({ status: "queued", reason: "Waiting for cloud host" })
  expect(queries[0]).toEqual([expect.any(Date), { agentId: "agent", userId: "alice" }])
  expect(queries[2]).toMatchObject({ where: { agentSession: { agentId: "agent", initiatorMembership: { userId: "alice", status: "active" } } } })
  owned = false
  const before = reads
  await expect(listAgentTasks("bob", "agent")).rejects.toThrow("not found")
  expect(reads).toBe(before)
})
