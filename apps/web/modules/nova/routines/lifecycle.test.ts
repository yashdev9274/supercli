import { beforeEach, expect, mock, test } from "bun:test"

type Run = { id: string; status: string; claimToken: string | null; leaseExpiresAt: Date | null; createdAt: Date; agentSessionId: string | null }
const now = new Date("2026-12-12T00:00:00Z")
let runs: Run[] = []
let race = false
let closedSessions: string[] = []
const updates: any[] = []
const db = {
  novaAgentRoutineRun: {
    findMany: async () => runs.filter((run) => run.status === "running").map((run) => ({ ...run })),
    updateMany: async ({ where, data }: any) => {
      const run = runs.find((run) => run.id === where.id)
      if (!run) return { count: 0 }
      if (race && where.OR) run.status = "completed"
      if (run.status !== where.status) return { count: 0 }
      if (where.claimToken !== undefined && run.claimToken !== where.claimToken) return { count: 0 }
      if (where.leaseExpiresAt?.gt && (!run.leaseExpiresAt || run.leaseExpiresAt <= where.leaseExpiresAt.gt)) return { count: 0 }
      if (where.OR && !(run.leaseExpiresAt ? run.leaseExpiresAt <= now : run.createdAt.getTime() <= now.getTime() - 300_000)) return { count: 0 }
      if (where.routine && runs.some((other) => ["running", "uncertain"].includes(other.status))) return { count: 0 }
      updates.push({ where, data })
      Object.assign(run, data)
      return { count: 1 }
    },
  },
  agentSession: { updateMany: async ({ where }: any) => { closedSessions.push(where.id); return { count: 1 } } },
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
}
mock.module("@super/db", () => ({ default: db }))
const { reconcileRoutineClaims, claimRoutineRun, assertRoutineClaim, RoutineLeaseLost } = await import("./lifecycle")
const run = (id: string, offset: number | null): Run => ({ id, status: "running", claimToken: "old-token", leaseExpiresAt: offset === null ? null : new Date(now.getTime() + offset), createdAt: new Date(now.getTime() - 600_000), agentSessionId: `session-${id}` })

beforeEach(() => { runs = []; race = false; closedSessions = []; updates.length = 0 })

test("restart reconciles expired and legacy claims without requeueing effects", async () => {
  runs = [run("expired", -1), run("legacy", null), run("live", 60_000)]
  expect(await reconcileRoutineClaims(now)).toBe(2)
  expect(runs.map((run) => run.status)).toEqual(["uncertain", "uncertain", "running"])
  expect(closedSessions).toEqual(["session-expired", "session-legacy"])
  expect(updates.every(({ data }) => data.claimToken === null && data.status !== "queued")).toBe(true)
  expect(await reconcileRoutineClaims(now)).toBe(0)
})

test("completion winning the recovery race is preserved", async () => {
  runs = [run("race", -1)]
  race = true
  expect(await reconcileRoutineClaims(now)).toBe(0)
  expect(runs[0].status).toBe("completed")
  expect(closedSessions).toHaveLength(0)
})

test("stale tokens and expired leases cannot authorize writes", async () => {
  runs = [run("run", 60_000)]
  // Use real wall time here because claim checks run at execution time.
  runs[0].leaseExpiresAt = new Date(Date.now() + 60_000)
  await expect(assertRoutineClaim(db as never, "run", "stale")).rejects.toBeInstanceOf(RoutineLeaseLost)
  runs[0].leaseExpiresAt = new Date(Date.now() - 1)
  await expect(assertRoutineClaim(db as never, "run", "old-token")).rejects.toBeInstanceOf(RoutineLeaseLost)
})

test.each(["running", "uncertain"])("%s predecessor holds a queued delivery instead of starting a second writer", async (status) => {
  runs = [{ ...run("old", 60_000), status }, { ...run("new", null), status: "queued", claimToken: null }]
  expect(await claimRoutineRun("new", "new-token", now)).toBe("waiting")
  expect(runs[1].status).toBe("queued")
})

test("duplicate claim attempts yield a single owner", async () => {
  runs = [{ ...run("run", null), status: "queued", claimToken: null }]
  expect(await claimRoutineRun("run", "winner", now)).toBe("claimed")
  expect(await claimRoutineRun("run", "loser", now)).toBe("replayed")
  expect(runs[0].claimToken).toBe("winner")
})
