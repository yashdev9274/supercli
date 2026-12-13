/** Run alone against a disposable localhost database named nova_phase4_test*. */
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../../../../packages/db/src/generated"

const configured = process.env.PHASE4_TEST_DATABASE_URL
const schema = `nova_phase4_${crypto.randomUUID().replaceAll("-", "")}`
const dbDirectory = fileURLToPath(new URL("../../../../packages/db/", import.meta.url))
const integration = configured ? describe : describe.skip
let client: PrismaClient
let sql: Pool
let organizationId = ""
const userId = `phase4-${crypto.randomUUID()}`
let membershipId = ""
let facts: typeof import("./agent-memory/facts")
let personalAgentTools: typeof import("./agents/personal-tools").personalAgentTools
let agentCapabilityGuard: typeof import("./agents/capability-service").agentCapabilityGuard

integration("Phase 4 PostgreSQL acceptance", () => {
  beforeAll(async () => {
    const url = new URL(configured!)
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/^\/nova_phase4_test[A-Za-z0-9_-]*$/.test(url.pathname)) throw new Error("Use a disposable localhost database named nova_phase4_test*")
    url.searchParams.set("schema", schema)
    const command = Bun.spawn(["bun", "x", "--no-install", "prisma", "db", "push", "--config", "./prisma.config.ts"], {
      cwd: dbDirectory, env: { ...process.env, DATABASE_URL_UNPOOLED: url.toString() }, stdout: "pipe", stderr: "pipe",
    })
    const [output, error, code] = await Promise.all([new Response(command.stdout).text(), new Response(command.stderr).text(), command.exited])
    if (code !== 0) throw new Error(`Disposable schema creation failed: ${output}\n${error}`)
    client = new PrismaClient({ adapter: new PrismaPg({ connectionString: configured, max: 10, options: `-c search_path=${schema}` }, { schema }), transactionOptions: { timeout: 15_000, maxWait: 15_000 } })
    sql = new Pool({ connectionString: configured, options: `-c search_path=${schema}` })
    mock.module("@super/db", () => ({ default: client }))
    mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => organizationId }))
    organizationId = (await client.organization.create({ data: { name: "Phase 4 test", slug: `phase4-${crypto.randomUUID()}` } })).id
    await client.user.create({ data: { id: userId, name: "Lifecycle fixture", email: `${userId}@example.invalid` } })
    membershipId = (await client.organizationMembership.create({ data: { userId, organizationId } })).id
    facts = await import("./agent-memory/facts")
    ;({ personalAgentTools } = await import("./agents/personal-tools"))
    ;({ agentCapabilityGuard } = await import("./agents/capability-service"))
  }, 60_000)

  afterAll(async () => {
    await client?.$disconnect()
    if (sql) {
      await sql.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await sql.end()
    }
  })

  async function fixture() {
    const agent = await client.novaAgent.create({ data: { organizationId, ownerUserId: userId, name: "Reviewer", instructions: "Cite evidence" } })
    const session = await client.agentSession.create({ data: { organizationId, initiatorMembershipId: membershipId, agentId: agent.id, objective: "Fixture" } })
    return { agent, session }
  }


  test("migration initializes policy and curated facts without changing agent identity", async () => {
    const { agent } = await fixture()
    await sql.query('DROP TABLE nova_creation_request; DROP TABLE nova_agent_fact; ALTER TABLE nova_agent DROP COLUMN capabilities')
    await sql.query(await readFile(`${dbDirectory}/prisma/migrations/20261213000000_nova_agent_capabilities/migration.sql`, "utf8"))
    await sql.query(await readFile(`${dbDirectory}/prisma/migrations/20261213010000_nova_creation_requests/migration.sql`, "utf8"))
    expect((await client.novaAgent.findUniqueOrThrow({ where: { id: agent.id } })).capabilities).toEqual({})
    expect(await facts.listAgentFacts(userId, agent.id)).toEqual([])
  })
  test("facts survive service reload, separate agents and refuse foreign ownership", async () => {
    const { agent, session } = await fixture()
    const other = await fixture()
    const saved = await facts.saveAgentFact(userId, agent.id, { content: "Prefer short reports", essential: true }, { sessionId: session.id })
    expect((await facts.listAgentFacts(userId, agent.id))[0]?.sourceSessionId).toBe(session.id)
    expect(await facts.listAgentFacts(userId, other.agent.id)).toEqual([])
    await expect(facts.listAgentFacts("someone-else", agent.id)).rejects.toThrow("not found")
    await expect(facts.saveAgentFact(userId, agent.id, { content: "Wrong provenance" }, { sessionId: other.session.id })).rejects.toThrow("not found")
    await facts.deleteAgentFact(userId, other.agent.id, saved.id)
    expect(await facts.listAgentFacts(userId, agent.id)).toHaveLength(1)
  })
  test("concurrent essential saves cannot exceed the eight-fact budget", async () => {
    const { agent } = await fixture()
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => facts.saveAgentFact(userId, agent.id, { content: `Fact ${index}`, essential: true })))
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(8)
    expect(await client.novaAgentFact.count({ where: { agentId: agent.id, essential: true } })).toBe(8)
  })
  test("concurrent edits reject stale revisions and deletion is permanent", async () => {
    const { agent } = await fixture()
    const fact = await facts.saveAgentFact(userId, agent.id, { content: "Original" })
    const results = await Promise.allSettled(["First", "Second"].map((content) => facts.updateAgentFact(userId, agent.id, fact.id, { content, revision: fact.revision })))
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    await facts.deleteAgentFact(userId, agent.id, fact.id)
    expect(await facts.listAgentFacts(userId, agent.id)).toEqual([])
    await expect(facts.updateAgentFact(userId, agent.id, fact.id, { content: "Restore", revision: 2 })).rejects.toThrow("changed")
  })
  test("history searches only the current agent's owned canonical conversations", async () => {
    const { agent, session } = await fixture()
    const other = await fixture()
    for (const thread of [session, other.session]) await client.agentSessionMessage.create({ data: { agentSessionId: thread.id, sequence: 1, role: "user", content: "Private search needle" } })
    await client.agentActivity.create({ data: { agentSessionId: session.id, sequence: 2, type: "response", body: "Completed needle report" } })
    const tools = personalAgentTools(userId, agent.id, session.id)
    const result = await tools.execute("nova_history_search", { query: "needle" })
    expect(result.messages).toHaveLength(1)
    expect(result.results).toHaveLength(1)
    expect((result.messages as any[])[0].agentSessionId).toBe(session.id)
    await expect(personalAgentTools("foreign", agent.id, session.id).execute("nova_history_search", { query: "needle" })).rejects.toThrow("not found")
  })
  test("persisted tool revocation is enforced after discovery", async () => {
    const { agent } = await fixture()
    const guard = agentCapabilityGuard(userId, agent.id)
    await guard.assert({ name: "write_file", domain: "workspace", access: "write" })
    await client.novaAgent.update({ where: { id: agent.id }, data: { capabilities: { workspace: "read" } } })
    await expect(guard.assert({ name: "write_file", domain: "workspace", access: "write" })).rejects.toThrow("revoked")
    await guard.assert({ name: "read_file", domain: "workspace", access: "read" })
  })
  test("simultaneous partial profile edits preserve both capability restrictions", async () => {
    const { agent } = await fixture()
    const { updateAgent } = await import("./agents/service")
    await Promise.all([updateAgent(userId, agent.id, { capabilities: { web: false } }), updateAgent(userId, agent.id, { capabilities: { memory: "none" } })])
    expect((await client.novaAgent.findUniqueOrThrow({ where: { id: agent.id } })).capabilities).toMatchObject({ web: false, memory: "none" })
  })

  test("simultaneous profile creation retries return one profile and reject changed input", async () => {
    const { createAgent } = await import("./agents/service")
    const input = { name: "Idempotent bot", instructions: "Cite sources", clientRequestId: crypto.randomUUID() }
    const results = await Promise.all([createAgent(userId, input), createAgent(userId, input)])
    expect(results[0]!.id).toBe(results[1]!.id)
    await expect(createAgent(userId, { ...input, name: "Changed" })).rejects.toThrow("different input")
    await client.novaAgent.delete({ where: { id: results[0]!.id } })
    await expect(createAgent(userId, input)).rejects.toThrow("deleted")
  })
  test("session retries create one surface and acknowledgement without starting work", async () => {
    const { createAgentSession } = await import("./sessions/service")
    const { agent } = await fixture()
    const input = { userId, objective: "Discuss a task", agentId: agent.id, clientRequestId: crypto.randomUUID() }
    const results = await Promise.all([createAgentSession(input), createAgentSession(input)])
    expect(results[0]!.id).toBe(results[1]!.id)
    const id = results[0]!.id
    expect(await client.sessionSurface.count({ where: { agentSessionId: id } })).toBe(1)
    expect(await client.agentActivity.count({ where: { agentSessionId: id } })).toBe(1)
    expect(await client.agentRun.count({ where: { agentSessionId: id } })).toBe(0)
    await expect(createAgentSession({ ...input, objective: "Changed" })).rejects.toThrow("different input")
  })
  test("ordinary side threads cannot borrow bot identity and explicit handoff is independent", async () => {
    const { createAgentSession } = await import("./sessions/service")
    const { agent } = await fixture()
    const source = await createAgentSession({ userId, objective: "Ordinary thread" })
    await expect(createAgentSession({ userId, objective: "Escalate", parentSessionId: source.id, agentId: agent.id })).rejects.toThrow("cannot switch")
    const target = await createAgentSession({ userId, objective: "Only this reviewed summary", agentId: agent.id, handoff: { sourceSessionId: source.id, reviewed: true } })
    const record = await client.agentSession.findUniqueOrThrow({ where: { id: target.id } })
    expect(record.parentSessionId).toBeNull()
    expect(record.localProjectId).toBeNull()
    expect(record.localWorkspaceBinding).toBeNull()
    expect(record.policySnapshot).toMatchObject({ handoff: { sourceSessionId: source.id, authority: "explicit-user-review" } })
    expect(await client.agentRun.count({ where: { agentSessionId: target.id } })).toBe(0)
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: source.id } })).agentId).toBeNull()
    await expect(createAgentSession({ userId, objective: "No source access", agentId: agent.id, handoff: { sourceSessionId: "foreign", reviewed: true } })).rejects.toThrow("not found")
    const inherited = await createAgentSession({ userId, objective: "Bot side thread", parentSessionId: target.id })
    expect(inherited.agentId).toBe(agent.id)
  })

  test("creation keys and explicit handoffs never cross account ownership", async () => {
    const { createAgent } = await import("./agents/service")
    const { createAgentSession } = await import("./sessions/service")
    const otherUser = `other-${crypto.randomUUID()}`
    await client.user.create({ data: { id: otherUser, name: "Other", email: `${otherUser}@example.invalid` } })
    await client.organizationMembership.create({ data: { userId: otherUser, organizationId } })
    const input = { name: "Same request", instructions: "Research", clientRequestId: crypto.randomUUID() }
    const [mine, other] = await Promise.all([createAgent(userId, input), createAgent(otherUser, input)])
    expect(mine.id).not.toBe(other.id)
    const source = await createAgentSession({ userId, objective: "Private source" })
    await expect(createAgentSession({ userId: otherUser, objective: "Borrow source", agentId: other.id, handoff: { sourceSessionId: source.id, reviewed: true } })).rejects.toThrow("not found")
    await expect(createAgentSession({ userId, objective: "Borrow bot", agentId: other.id, handoff: { sourceSessionId: source.id, reviewed: true } })).rejects.toThrow("Agent not found")
  })

})
