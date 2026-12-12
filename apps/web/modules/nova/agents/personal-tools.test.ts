import { expect, mock, test } from "bun:test"

let owned = true
const queries: any[] = []
mock.module("@super/db", () => ({ default: {
  novaAgent: { findFirst: async () => owned ? { id: "agent" } : null },
  novaAgentFact: { findMany: async () => Array.from({ length: 12 }, (_, index) => ({ id: `fact-${index}`, content: `Preference ${index}` })) },
  agentSessionMessage: { findMany: async (query: any) => { queries.push(query); return [{ agentSessionId: "chat", sequence: 1, role: "user", content: "x".repeat(5000) }] } },
  agentActivity: { findMany: async (query: any) => { queries.push(query); return [{ agentSessionId: "chat", sequence: 2, body: "y".repeat(5000) }] } },
} }))
const { personalAgentTools } = await import("./personal-tools")
test("history queries scope both requests and results to owned agent conversations and bound output", async () => {
  const result = await personalAgentTools("alice", "agent", "chat").execute("nova_history_search", { query: "evidence" })
  for (const query of queries) {
    expect(query.where.agentSession).toEqual({ agentId: "agent", agent: { ownerUserId: "alice" }, initiatorMembership: { userId: "alice", status: "active" } })
    expect(query.take).toBe(10)
  }
  expect((result.messages as any[])[0].content).toHaveLength(2000)
  expect((result.results as any[])[0].body).toHaveLength(2000)
})
test("history refuses foreign ownership and invalid search input before querying content", async () => {
  const count = queries.length
  await expect(personalAgentTools("alice", "agent", "chat").execute("nova_history_search", { query: "" })).rejects.toThrow()
  owned = false
  await expect(personalAgentTools("bob", "agent", "chat").execute("nova_history_search", { query: "private" })).rejects.toThrow("not found")
  expect(queries).toHaveLength(count)
})

test("memory list offers bounded searchable pages instead of inflating every inference", async () => {
  owned = true
  const tools = personalAgentTools("alice", "agent", "chat")
  const page = await tools.execute("nova_memory_list", {})
  expect(page.facts).toHaveLength(5)
  expect(page.nextOffset).toBe(5)
  expect(page.total).toBe(12)
  const search = await tools.execute("nova_memory_list", { query: "Preference 11" })
  expect(search.facts).toHaveLength(1)
  expect(search.nextOffset).toBeNull()
})
