import { beforeEach, expect, mock, test } from "bun:test"

let routineStatus = "active"
let agentStatus = "active"
let lookupFails = false
let invalidConfig = false
let effects = 0
let tokenCalls = 0
let finishReason = "stop"
let loseLease = false
let requestCancellation = false
let cancellationRequested = false
let status = "queued"
let token: string | null = null
const updates: Array<{ where: any; data: any }> = []
const queries: Array<{ where: any }> = []
const routine = () => ({
  id: "routine", status: routineStatus, agent: { id: "agent", status: agentStatus, instructions: "Cite evidence", effort: "high" },
  ownerUser: { email: "test@example.com", name: "Test" }, ownerUserId: "user", organizationId: "org", agentId: "agent",
  name: invalidConfig ? "" : "Brief", instructions: "Research", hour: 9, minute: 0, timezone: "UTC",
})
const db = {
  novaAgent: { findFirst: async () => ({ id: "agent", capabilities: {} }) },
  novaAgentFact: { findMany: async () => [] },
  agentRun: { findMany: async () => [] },
  novaAgentRoutineRun: {
    findUnique: async () => ({ cancellationAt: cancellationRequested ? new Date() : null }),
    updateMany: async (query: { where: any; data: any }) => {
      const { where, data } = query
      if (typeof where.status === "string" && where.status !== status) return { count: 0 }
      if (where.claimToken !== undefined && where.claimToken !== token) return { count: 0 }
      updates.push(query)
      if (data.status) status = data.status
      if (data.claimToken !== undefined) token = data.claimToken
      return { count: 1 }
    },
    findUniqueOrThrow: async () => {
      if (lookupFails) throw new Error("Lookup unavailable")
      return { routine: routine() }
    },
    update: async (query: { where: any; data: any }) => {
      updates.push(query)
      if (query.data.status) status = query.data.status
      if (query.data.claimToken !== undefined) token = query.data.claimToken
    },
    findMany: async (query: { where: any }) => { queries.push(query); return [] },
  },
  novaAgentRoutine: {
    findFirst: async (query: { where: any }) => { queries.push(query); return null },
    findMany: async (query: { where: any }) => { queries.push(query); return [] },
    update: async () => ({}),
  },
  agentSession: { create: async () => ({ id: "session" }), update: async () => ({}) },
  organizationMembership: { findUniqueOrThrow: async () => ({ id: "member" }) },
  sessionSurface: { create: async () => ({}) },
  agentSessionMessage: { create: async () => ({}) },
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
}
mock.module("@super/db", () => ({ default: db }))
mock.module("@/inngest/client", () => ({ inngest: { send: async () => {} } }))
mock.module("@/modules/nova/harness/auth", () => ({ ensureHarnessToken: async () => { tokenCalls++; return { token: "token" } } }))
mock.module("@/modules/nova/harness/agent", () => ({ streamHarnessAgent: async function* (input: { signal: AbortSignal }) {
  effects++
  if (requestCancellation) {
    cancellationRequested = true
    await new Promise<void>((resolve) => { if (input.signal.aborted) resolve(); else input.signal.addEventListener("abort", () => resolve(), { once: true }) })
    input.signal.throwIfAborted()
  }
  if (loseLease) { status = "uncertain"; token = null }
  yield { type: "text", content: "Evidence-based report" }
  yield { type: "finish", reason: finishReason }
} }))
mock.module("../agent-memory/service", () => ({ searchAgentMemory: async () => [] }))
mock.module("./inference", () => ({ routineInference: async () => ({}) }))

const { executeRoutineRun, queueRoutine, reconcileRoutines } = await import("./runner")

beforeEach(() => {
  routineStatus = agentStatus = "active"
  requestCancellation = cancellationRequested = false
  lookupFails = invalidConfig = loseLease = false
  tokenCalls = effects = 0
  status = "queued"
  token = null
  finishReason = "stop"
  updates.length = queries.length = 0
})

test("a paused routine cancels an already queued delivery before runtime access", async () => {
  routineStatus = "paused"
  expect(await executeRoutineRun("run")).toEqual({ status: "cancelled" })
  expect(status).toBe("cancelled")
  expect(updates.at(-1)?.data.completedAt).toBeInstanceOf(Date)
  expect(tokenCalls).toBe(0)
})

test("an archived agent cancels an already queued delivery", async () => {
  agentStatus = "archived"
  expect(await executeRoutineRun("run")).toEqual({ status: "cancelled" })
  expect(tokenCalls).toBe(0)
})

test("invalid saved configuration fails the claimed run instead of leaving it running", async () => {
  invalidConfig = true
  await expect(executeRoutineRun("run")).rejects.toThrow()
  expect(status).toBe("failed")
  expect(tokenCalls).toBe(0)
})

test("lookup failures after claiming are recorded", async () => {
  lookupFails = true
  await expect(executeRoutineRun("run")).rejects.toThrow("Lookup unavailable")
  expect(updates.at(-1)?.data).toMatchObject({ status: "failed", reason: "Lookup unavailable" })
})

test("duplicate deliveries do not access runtime or alter a claimed run", async () => {
  status = "completed"
  expect(await executeRoutineRun("run")).toEqual({ status: "replayed" })
  expect(updates).toHaveLength(0)
  expect(tokenCalls).toBe(0)
})

test("queueing and reconciliation exclude archived agents and hold uncertain routines", async () => {
  await queueRoutine("routine", "delivery")
  await reconcileRoutines()
  expect(queries[0].where).toMatchObject({ status: "active", agent: { status: "active" }, runs: { none: { status: "uncertain" } } })
  expect(queries[2].where.routine).toMatchObject({ status: "active", agent: { status: "active" } })
  expect(queries[3].where).toMatchObject({ status: "active", agent: { status: "active" } })
})

test("a successful delivery links its session before inference and clears its lease on completion", async () => {
  expect(await executeRoutineRun("run")).toEqual({ status: "completed", sessionId: "session" })
  expect(updates[0].data).toMatchObject({ status: "running", claimToken: expect.any(String), leaseExpiresAt: expect.any(Date) })
  expect(updates.findIndex((query) => query.data.agentSessionId === "session")).toBeLessThan(updates.length - 1)
  expect(updates.at(-1)?.data).toMatchObject({ status: "completed", claimToken: null, leaseExpiresAt: null })
  expect(effects).toBe(1)
})

test.each(["error", "cancelled", "length"])("%s exits after inference retain uncertainty and cannot replay", async (reason) => {
  finishReason = reason
  await expect(executeRoutineRun("run")).rejects.toThrow("complete result")
  expect(status).toBe("uncertain")
  expect(await executeRoutineRun("run")).toEqual({ status: "replayed" })
  expect(effects).toBe(1)
})

test("a stale worker cannot overwrite reconciliation with a late success", async () => {
  loseLease = true
  expect(await executeRoutineRun("run")).toEqual({ status: "uncertain" })
  expect(status).toBe("uncertain")
  expect(updates.some((query) => query.data.status === "completed")).toBe(false)
})


test("routine cancellation interrupts inference and conservatively holds uncertain effects", async () => {
  requestCancellation = true
  await expect(executeRoutineRun("run")).rejects.toThrow("Cancellation requested")
  expect(status).toBe("uncertain")
  expect(effects).toBe(1)
})
