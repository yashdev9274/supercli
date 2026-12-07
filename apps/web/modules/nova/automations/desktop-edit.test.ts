import { beforeEach, expect, mock, test } from "bun:test"

let role = "member"
let count = 1
const schedule = { type: "schedule" as const, day: 1, hour: 9, minute: 0, timezone: "UTC" }
const row = {
  id: "a1", organizationId: "org1", creatorMembershipId: "m1", version: 3,
  name: "Review", instructions: "Review", provider: "supercode", model: "deepseek-v4-flash",
  status: "paused", runAsMembershipId: "m1", triggers: [{ type: "webhook" }, schedule],
  creator: { user: { name: "Owner" } }, runAs: { user: { name: "Owner" } },
  createdAt: new Date(), updatedAt: new Date(), lastRunAt: null, runs: [],
}
const updateMany = mock(async (_input: unknown) => ({ count }))
mock.module("@super/db", () => ({ default: {
  user: { findUnique: async () => ({ organizationId: "org1" }) },
  organizationMembership: { findUnique: async () => ({ id: role === "outsider" ? "m2" : "m1", role: "member", status: "active", organizationId: "org1" }) },
  novaAutomation: { findFirst: async () => row, updateMany },
} }))

const { editAutomationText } = await import("./service")
beforeEach(() => { role = "member"; count = 1; updateMany.mockClear() })

test("desktop schedule edit keeps non-schedule triggers, status and run-as unchanged", async () => {
  const replacement = { index: 1, day: 5, hour: 18, minute: 15, timezone: "Asia/Kolkata" }
  await editAutomationText("u1", { id: "a1", name: "Updated", instructions: "Review changes", version: 3, schedules: [replacement] })
  expect(updateMany.mock.calls[0][0]).toEqual({
    where: { id: "a1", organizationId: "org1", version: 3 },
    data: { name: "Updated", instructions: "Review changes", version: { increment: 1 }, triggers: [{ type: "webhook" }, { type: "schedule", frequency: "weekly", day: 5, hour: 18, minute: 15, timezone: "Asia/Kolkata" }] },
  })
})

test("desktop schedule edit rejects replaced indices, removed schedules and stale versions", async () => {
  const input = { id: "a1", name: "Review", instructions: "Review", version: 3 }
  for (const change of [{ schedules: [] }, { schedules: [{ day: 1, hour: 9, minute: 0, timezone: "UTC", index: 0 }] }, { version: 2 }]) {
    await expect(editAutomationText("u1", { ...input, ...change })).rejects.toThrow()
  }
  expect(updateMany).not.toHaveBeenCalled()
  count = 0
  await expect(editAutomationText("u1", input)).rejects.toThrow("refresh")
})

test("desktop text-only edit preserves schedules and checks management access", async () => {
  const input = { id: "a1", name: "Review", instructions: "Review", version: 3 }
  role = "outsider"
  await expect(editAutomationText("u2", input)).rejects.toThrow("Only the creator")
  expect(updateMany).not.toHaveBeenCalled()
  role = "member"
  await editAutomationText("u1", input)
  expect(updateMany.mock.calls[0][0]).toEqual({ where: { id: "a1", organizationId: "org1", version: 3 }, data: { name: "Review", instructions: "Review", version: { increment: 1 } } })
})
