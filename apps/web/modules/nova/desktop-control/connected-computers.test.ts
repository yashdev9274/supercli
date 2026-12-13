import { expect, mock, test } from "bun:test"
let enabled = true
let revoked = false
let lastSeenAt = new Date()
let query: any
mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => "org" }))
mock.module("@super/db", () => ({ default: {
  organizationMembership: { findFirst: async () => ({ id: "membership" }) },
  desktopDevice: { findFirst: async (input: any) => {
    query = input
    return input.where.userId === "alice" && enabled && !revoked && lastSeenAt > input.where.lastSeenAt.gt ? { id: "mac-1", organizationId: "org" } : null
  } },
} }))
const { requireConnectedComputer } = await import("./connected-computers")

test("bound hosts require owner enrollment, an enabled connection and fresh presence", async () => {
  expect((await requireConnectedComputer("alice", "mac-1")).id).toBe("mac-1")
  expect(query.where).toMatchObject({ id: "mac-1", userId: "alice", organizationId: "org", status: "cua-enabled", revokedAt: null })
  await expect(requireConnectedComputer("bob", "mac-1")).rejects.toThrow("offline")
  lastSeenAt = new Date(Date.now() - 60_000)
  await expect(requireConnectedComputer("alice", "mac-1")).rejects.toThrow("offline")
  lastSeenAt = new Date()
  enabled = false
  await expect(requireConnectedComputer("alice", "mac-1")).rejects.toThrow("disabled")
  enabled = true
  revoked = true
  await expect(requireConnectedComputer("alice", "mac-1")).rejects.toThrow("offline")
})
