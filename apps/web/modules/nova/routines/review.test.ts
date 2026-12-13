import { expect, mock, test } from "bun:test"
let query: any
let changed = true
mock.module("@super/db", () => ({ default: {
  organizationMembership: { findUnique: async () => ({ status: "active" }) },
  novaAgent: { findFirst: async () => ({ id: "agent" }) },
  novaAgentRoutineRun: { findFirst: async () => null, updateMany: async (input: unknown) => { query = input; return { count: changed ? 1 : 0 } } },
} }))
mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => "org" }))
const { resolveRoutineRun } = await import("./service")
test("routine review is scoped to owner, agent, routine and uncertain delivery", async () => {
  expect(await resolveRoutineRun("alice", "agent", "routine", "run")).toEqual({ status: "reviewed" })
  expect(query.where).toEqual({ id: "run", routineId: "routine", status: "uncertain", routine: { agentId: "agent", organizationId: "org", ownerUserId: "alice" } })
  expect(query.data.status).toBe("reviewed")
  changed = false
  await expect(resolveRoutineRun("bob", "agent", "routine", "run")).rejects.toThrow("not found")
})
