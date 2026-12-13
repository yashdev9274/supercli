import { expect, mock, test } from "bun:test"

let owner = "alice"
let capabilities: unknown = {}
const scopes: unknown[] = []
mock.module("@super/db", () => ({ default: { novaAgent: { findFirst: async ({ where }: any) => {
  scopes.push(where)
  return where.id === "agent" && where.ownerUserId === owner ? { capabilities } : null
} } } }))
const { agentCapabilityGuard } = await import("./capability-service")

test("a tool offered earlier loses authorization after policy revocation", async () => {
  const guard = agentCapabilityGuard("alice", "agent", ["workspace-a"])
  await guard.assert({ name: "read_file", domain: "workspace", access: "read" })
  capabilities = { workspaceIds: ["workspace-b"] }
  await expect(guard.assert({ name: "read_file", domain: "workspace", access: "read" })).rejects.toThrow("outside")
  capabilities = { integrations: "none" }
  await expect(guard.assert({ name: "SLACK_GET_MESSAGES", domain: "integrations", toolkit: "slack", access: "read" })).rejects.toThrow("revoked")
  expect(scopes).toHaveLength(3)
})
test("guards are owner scoped and reject disabled/deleted agents", async () => {
  await expect(agentCapabilityGuard("bob", "agent").load()).rejects.toThrow("not found")
  owner = "bob"
  await expect(agentCapabilityGuard("alice", "agent").load()).rejects.toThrow("not found")
  expect(scopes.at(-1)).toEqual({ id: "agent", ownerUserId: "alice", status: "active" })
})
