import { beforeEach, expect, mock, test } from "bun:test"

let status = "executing"
let owner = "alice"
let activeRunId: string | null = "run"
let sequence = 1
let activities: any[] = []
let lastQuery: any
const db = {
  novaAgentRoutineRun: { updateMany: async () => ({ count: 0 }) },
  agentRun: {
    findMany: async (query: unknown) => { lastQuery = query; return status === "executing" ? [{ id: "run", agentSessionId: "thread" }] : [] },
    updateMany: async ({ where, data }: any) => {
      if (where.status === "uncertain" && (status !== "uncertain" || where.agentSession.initiatorMembership.userId !== owner)) return { count: 0 }
      if (where.status?.in && !where.status.in.includes(status)) return { count: 0 }
      status = data.status
      return { count: 1 }
    },
  },
  agentSession: {
    update: async () => ({ nextSequence: ++sequence }),
    updateMany: async () => { activeRunId = null; return { count: 1 } },
  },
  agentActivity: {
    create: async ({ data }: any) => { activities.push(data) },
    updateMany: async ({ data }: any) => { activities = activities.map((activity) => ({ ...activity, ...data })); return { count: 1 } },
  },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
}
mock.module("@super/db", () => ({ default: db }))
const { reconcileTurnClaims, resolveTurnClaim } = await import("./recovery")
beforeEach(() => { status = "executing"; owner = "alice"; activeRunId = "run"; activities = []; sequence = 1 })

test("worker loss creates one uncertainty notice and preserves the conversation hold", async () => {
  expect(await reconcileTurnClaims()).toBe(1)
  expect(status).toBe("uncertain")
  expect(activeRunId).toBe("run")
  expect(activities[0]).toMatchObject({ type: "error", status: "uncertain", runId: "run" })
  expect(await reconcileTurnClaims()).toBe(0)
  expect(activities).toHaveLength(1)
  expect(lastQuery.where.policySnapshot).toEqual({ path: ["mode"], equals: "web_engineer" })
  expect(lastQuery.where.status.in).not.toContain("awaiting_input")
})

test("only the owner can review uncertainty, and review never requeues the run", async () => {
  await reconcileTurnClaims()
  await expect(resolveTurnClaim("bob", "thread", "run")).rejects.toThrow("not found")
  expect(activeRunId).toBe("run")
  expect(await resolveTurnClaim("alice", "thread", "run")).toEqual({ status: "reviewed" })
  expect(status).toBe("interrupted")
  expect(activeRunId).toBeNull()
  expect(activities[0].status).toBe("reviewed")
  await expect(resolveTurnClaim("alice", "thread", "run")).rejects.toThrow("already reviewed")
})
