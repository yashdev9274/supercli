import { beforeEach, expect, mock, test } from "bun:test"

let capabilities: unknown = {}
let cancelled = false
let owned = true
let host: unknown = { kind: "cloud" }
let status = "queued"
let claimToken = ""
let lease = new Date(Date.now() + 60_000)
let replayed = false
let activeRunId: string | null = "run"
const activityData: Array<Record<string, unknown>> = []
let savedPolicy: unknown
const db = {
  agentSession: {
    findFirst: async () => owned ? { id: "thread", agent: { executionHost: host, capabilities }, localWorkspaceBinding: null } : null,
    update: async () => ({ nextSequence: 3 }),
    updateMany: async () => { activeRunId = null; return { count: 1 } },
  },
  agentRun: { findFirst: async () => ({ status, cancellationAt: cancelled ? new Date() : null }), updateMany: async ({ where, data }: any) => {
    if (where.status !== status) return { count: 0 }
    if (where.policySnapshot && where.policySnapshot.equals !== claimToken) return { count: 0 }
    if (where.executionLeaseExpiresAt && lease <= where.executionLeaseExpiresAt.gt) return { count: 0 }
    status = data.status
    if (data.executionLeaseExpiresAt) lease = data.executionLeaseExpiresAt
    if (data.policySnapshot) { savedPolicy = data.policySnapshot; claimToken = data.policySnapshot.localClaimToken }
    return { count: 1 }
  } },
  agentActivity: { create: async ({ data }: { data: Record<string, unknown> }) => { activityData.push(data); return { ...data, createdAt: new Date() } } },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
}
mock.module("@super/db", () => ({ default: db }))
mock.module("./service", () => ({ postSessionMessage: async () => ({ replayed, runId: "run", message: { sequence: 1, content: "Task" } }) }))
mock.module("./turn", () => ({ buildTurnContext: async () => ({ identity: "You are Researcher. Cite evidence.", history: [{ role: "assistant", content: "Report already posted; receipt 123" }] }) }))
const { startLocalTurn, finishLocalTurn, localTurnStatus } = await import("./local-turn")
const input = { content: "Continue", clientMessageId: "123e4567-e89b-42d3-a456-426614174000", model: "claude-code", mode: "chat" }

beforeEach(() => { capabilities = {}; cancelled = false; owned = true; host = { kind: "cloud" }; status = "queued"; claimToken = ""; lease = new Date(Date.now() + 60_000); replayed = false; activeRunId = "run"; activityData.length = 0 })

test("local execution gets canonical identity/history and a bounded server lease", async () => {
  const delivery = await startLocalTurn("alice", "thread", input)
  expect(delivery.replayed).toBe(false)
  if (delivery.replayed) throw new Error("Unexpected replay")
  expect(delivery.prompt).toContain("Researcher. Cite evidence.")
  expect(delivery.prompt).toContain("receipt 123")
  expect(status).toBe("executing")
  expect(savedPolicy).toMatchObject({ mode: "web_engineer", execution: { host: "local-companion" } })
  await finishLocalTurn("alice", "thread", { runId: "run", token: delivery.token, body: "Report", completed: true })
  expect(status).toBe("completed")
  expect(activeRunId).toBeNull()
  expect(activityData[0]).toMatchObject({ type: "response", body: "Report" })
})

test("duplicate local delivery cannot start another provider turn", async () => {
  replayed = true
  expect(await startLocalTurn("alice", "thread", input)).toEqual({ replayed: true, runId: "run" })
  expect(status).toBe("queued")
})

test("account ownership and desktop host bindings are checked before local execution", async () => {
  owned = false
  await expect(startLocalTurn("bob", "thread", input)).rejects.toThrow("not found")
  owned = true
  host = { kind: "desktop", deviceId: "mac-1" }
  await expect(startLocalTurn("alice", "thread", input)).rejects.toThrow("selected computer")
  expect(status).toBe("queued")
})

test("stale or mismatched local completion cannot release the conversation", async () => {
  const delivery = await startLocalTurn("alice", "thread", input)
  if (delivery.replayed) throw new Error("Unexpected replay")
  await expect(finishLocalTurn("alice", "thread", { runId: "run", token: crypto.randomUUID(), body: "Report", completed: true })).rejects.toThrow("expired")
  lease = new Date(Date.now() - 1)
  await expect(finishLocalTurn("alice", "thread", { runId: "run", token: delivery.token, body: "Report", completed: true })).rejects.toThrow("expired")
  expect(activeRunId).toBe("run")
  expect(activityData).toHaveLength(0)
})

test("interrupted local execution records uncertainty and retains its hold", async () => {
  const delivery = await startLocalTurn("alice", "thread", input)
  if (delivery.replayed) throw new Error("Unexpected replay")
  await finishLocalTurn("alice", "thread", { runId: "run", token: delivery.token, body: "Partial output", completed: false })
  expect(status).toBe("uncertain")
  expect(activeRunId).toBe("run")
  expect(activityData[0]).toMatchObject({ type: "error", status: "uncertain" })
})


test("local observers stop on owner cancellation or lost execution ownership", async () => {
  status = "executing"
  expect((await localTurnStatus("alice", "thread", "run")).stop).toBe(false)
  cancelled = true
  expect((await localTurnStatus("alice", "thread", "run")).stop).toBe(true)
  owned = false
  await expect(localTurnStatus("bob", "thread", "run")).rejects.toThrow("not found")
})

test("restricted policies refuse local runtime starts and stop existing observers", async () => {
  capabilities = { workspace: "read" }
  await expect(startLocalTurn("alice", "thread", input)).rejects.toThrow("cannot enforce")
  expect(status).toBe("queued")
  status = "executing"
  expect((await localTurnStatus("alice", "thread", "run")).stop).toBe(true)
})
