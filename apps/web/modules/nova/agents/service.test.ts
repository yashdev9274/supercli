import { expect, mock, test } from "bun:test"
let allowed = false
let writes = 0
let deviceQuery: unknown
let saved: Record<string, unknown> = {}
mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => "org" }))
const db = {
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
  organizationMembership: { findUnique: async () => ({ status: "active" }) },
  desktopDevice: { findFirst: async (query: unknown) => { deviceQuery = query; return allowed ? { id: "mac-1" } : null } },
  novaAgent: {
    findFirst: async () => ({ id: "agent", capabilities: { workspace: "read", memory: "none" } }),
    update: async ({ data }: { data: Record<string, unknown> }) => { writes++; saved = data; return { id: "agent", ownerUserId: "alice", name: "Name", description: null, instructions: "Cite sources", provider: "codex", model: "selected", avatarType: "clover", avatarColor: "red", effort: "high", status: "active", executionHost: { kind: "desktop", deviceId: "mac-1" }, createdAt: new Date(), updatedAt: new Date(), archivedAt: null } },
  },
}
mock.module("@super/db", () => ({ default: db }))
const { updateAgent } = await import("./service")

test("binding a host verifies account ownership and enrollment before persisting", async () => {
  await expect(updateAgent("alice", "agent", { executionHost: { kind: "desktop", deviceId: "mac-1" } })).rejects.toThrow("owned by your account")
  expect(writes).toBe(0)
  expect(deviceQuery).toMatchObject({ where: { id: "mac-1", userId: "alice", organizationId: "org", revokedAt: null } })
  allowed = true
  expect((await updateAgent("alice", "agent", { executionHost: { kind: "desktop", deviceId: "mac-1" } })).executionHost).toEqual({ kind: "desktop", deviceId: "mac-1" })
})

test("renaming does not reset the saved execution configuration", async () => {
  await updateAgent("alice", "agent", { name: "Renamed" })
  expect(saved).toEqual({ name: "Renamed" })
})

test("partial permission edits preserve restrictions on omitted capabilities", async () => {
  await updateAgent("alice", "agent", { capabilities: { web: false } })
  expect(saved.capabilities).toMatchObject({ workspace: "read", memory: "none", web: false })
})
