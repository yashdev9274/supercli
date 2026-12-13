import { beforeEach, expect, mock, test } from "bun:test"

let owned = true
let activeRunId: string | null = null
let runStatus = "queued"
let cancelled = false
let request: unknown = { content: "Original queued task", provider: "supercode", model: "selected", mode: "chat" }
let messageReads = 0
const original = { id: "message", surfaceId: "surface", sequence: 2, content: "Original queued task", createdAt: new Date() }
const db = {
  organizationMembership: { findUnique: async () => ({ id: "member", status: "active" }) },
  agentSession: {
    findFirst: async () => owned ? { id: "thread", activeRunId, agentId: null, localWorkspaceBinding: null, nextSequence: 9 } : null,
    update: async ({ data }: { data: { activeRunId: string } }) => { activeRunId = data.activeRunId },
  },
  agentRun: { findFirst: async ({ where }: any) => {
    if (where.agentSession && (!owned || where.agentSession.initiatorMembership.userId !== "alice")) return null
    return runStatus === "queued" && !cancelled ? { id: "run", policySnapshot: { deliveryRequest: request } } : null
  } },
  agentSessionMessage: { findFirstOrThrow: async () => { messageReads++; return original } },
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
}
mock.module("@super/db", () => ({ default: db }))
mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => "org" }))
const { readQueuedDelivery, activateQueuedDelivery } = await import("./service")

beforeEach(() => { owned = true; activeRunId = null; runStatus = "queued"; cancelled = false; messageReads = 0; request = { content: "Original queued task", provider: "supercode", model: "selected", mode: "chat" } })

test("activation reuses the original message and latest context sequence without creating a new delivery", async () => {
  expect(await readQueuedDelivery("alice", "thread", "run")).toMatchObject({ content: "Original queued task", model: "selected" })
  const result = await activateQueuedDelivery("alice", "thread", "run")
  expect(result).toMatchObject({ runId: "run", latestSequence: 8, message: { id: "message", sequence: 2, content: "Original queued task" } })
  expect(activeRunId).toBe("run")
  expect(messageReads).toBe(1)
})

test("busy activation leaves a delivery pending without touching its original message", async () => {
  activeRunId = "another-run"
  await expect(activateQueuedDelivery("alice", "thread", "run")).rejects.toThrow("still working")
  expect(activeRunId).toBe("another-run")
  expect(messageReads).toBe(0)
})

test("a reservation left by a worker before claiming inference can be activated again", async () => {
  activeRunId = "run"
  expect((await activateQueuedDelivery("alice", "thread", "run")).message.id).toBe("message")
})

test("ownership, cancellation and terminal state prevent delivery replay", async () => {
  await expect(readQueuedDelivery("bob", "thread", "run")).rejects.toThrow("unavailable")
  owned = false
  await expect(activateQueuedDelivery("bob", "thread", "run")).rejects.toThrow("unavailable")
  owned = true
  cancelled = true
  await expect(readQueuedDelivery("alice", "thread", "run")).rejects.toThrow("unavailable")
  cancelled = false
  runStatus = "completed"
  await expect(activateQueuedDelivery("alice", "thread", "run")).rejects.toThrow("unavailable")
  expect(messageReads).toBe(0)
})
