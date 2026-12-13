import { afterAll, expect, mock, test } from "bun:test"

const queries: unknown[] = []
let owned = true
mock.module("@super/db", () => ({ default: {
  novaAgent: { findFirst: async () => owned ? { id: "agent", organizationId: "org" } : null },
  novaAgentMemoryLink: { groupBy: async (query: unknown) => { queries.push(query); return [{ status: "failed", _count: { _all: 2 } }, { status: "indexed", _count: { _all: 4 } }] } },
} }))
const { agentMemoryHealth } = await import("./service")
const original = process.env.SUPERMEMORY_API_KEY

afterAll(() => { if (original === undefined) delete process.env.SUPERMEMORY_API_KEY; else process.env.SUPERMEMORY_API_KEY = original })

test("memory status reports local indexing failures even without a remote service key", async () => {
  delete process.env.SUPERMEMORY_API_KEY
  expect(await agentMemoryHealth("alice", "agent")).toEqual({ configured: false, storage: "hosted", indexed: 4, failed: 2, queued: 0, deleting: 0, workerEnabled: process.env.NOVA_AGENT_MEMORY_JOBS_ENABLED === "1" })
  expect(queries[0]).toMatchObject({ where: { ownerUserId: "alice", agentId: "agent" } })
})

test("unowned agents cannot expose indexing counts", async () => {
  const before = queries.length
  owned = false
  await expect(agentMemoryHealth("bob", "agent")).rejects.toThrow("Agent not found")
  expect(queries).toHaveLength(before)
})
