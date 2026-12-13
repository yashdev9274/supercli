import { beforeEach, expect, mock, test } from "bun:test"

let owned = true
let essentialCount = 0
let fact: unknown = null
let duplicate: unknown = null
const writes: Array<{ method: string; query: any }> = []
const db = {
  $queryRaw: async () => owned ? [{ id: "agent" }] : [],
  $transaction: async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(db),
  novaAgent: { findFirst: async () => owned ? { id: "agent" } : null },
  agentSession: { findFirst: async () => null },
  novaAgentFact: {
    findFirst: async ({ where }: any) => where.content ? duplicate : fact,
    findMany: async () => Array.from({ length: essentialCount }, () => ({ essential: true })),
    count: async () => essentialCount,
    create: async (query: any) => { writes.push({ method: "create", query }); return { id: "fact", ...query.data } },
    update: async (query: any) => { writes.push({ method: "update", query }); return query.data },
    deleteMany: async (query: any) => { writes.push({ method: "delete", query }); return { count: 0 } },
  },
}
mock.module("@super/db", () => ({ default: db }))
const { saveAgentFact, updateAgentFact, deleteAgentFact, listAgentFacts } = await import("./facts")
beforeEach(() => { owned = true; essentialCount = 0; fact = duplicate = null; writes.length = 0 })

test("unowned agents cannot browse, save, update or delete curated facts", async () => {
  owned = false
  for (const call of [() => listAgentFacts("foreign", "agent"), () => saveAgentFact("foreign", "agent", { content: "Private" }), () => updateAgentFact("foreign", "agent", "fact", { content: "Changed", revision: 1 }), () => deleteAgentFact("foreign", "agent", "fact")]) await expect(call()).rejects.toThrow("not found")
  expect(writes).toHaveLength(0)
})
test("saving enforces content, provenance and essential bounds before writing", async () => {
  await expect(saveAgentFact("alice", "agent", { content: "x".repeat(2001) })).rejects.toThrow()
  await expect(saveAgentFact("alice", "agent", { content: "Fact" }, { sessionId: "another-agent-chat" })).rejects.toThrow("not found")
  essentialCount = 8
  await expect(saveAgentFact("alice", "agent", { content: "Fact", essential: true })).rejects.toThrow("eight")
  expect(writes).toHaveLength(0)
  await saveAgentFact("alice", "agent", { content: " Searchable only " })
  expect(writes[0]?.query.data).toMatchObject({ agentId: "agent", content: "Searchable only", essential: false, source: "user" })
})
test("repeat saves deduplicate without creating another curated fact", async () => {
  duplicate = { id: "existing", content: "Preference" }
  expect((await saveAgentFact("alice", "agent", { content: "Preference" })).id).toBe("existing")
  expect(writes).toHaveLength(0)
})
test("editing requires the current revision and respects essential promotion limits", async () => {
  await expect(updateAgentFact("alice", "agent", "fact", { content: "Changed", revision: 1 })).rejects.toThrow("changed")
  fact = { id: "fact", essential: false }
  essentialCount = 8
  await expect(updateAgentFact("alice", "agent", "fact", { essential: true, revision: 1 })).rejects.toThrow("eight")
  await updateAgentFact("alice", "agent", "fact", { content: "Changed", revision: 1 })
  expect(writes[0]?.query.data).toEqual({ content: "Changed", revision: { increment: 1 } })
})
test("forgetting a foreign fact ID never issues an unscoped delete", async () => {
  await deleteAgentFact("alice", "agent", "foreign-fact")
  expect(writes[0]?.query.where).toEqual({ id: "foreign-fact", agentId: "agent" })
})
