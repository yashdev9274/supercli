/** Run alone against a disposable localhost database named nova_phase6_test*. */
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../../../../packages/db/src/generated"

const configured = process.env.PHASE6_TEST_DATABASE_URL
const schema = `nova_phase6_${crypto.randomUUID().replaceAll("-", "")}`
const dbDirectory = fileURLToPath(new URL("../../../../packages/db/", import.meta.url))
const integration = configured ? describe : describe.skip
let client: PrismaClient
let sql: Pool
let organizationId = ""
const userId = `phase6-${crypto.randomUUID()}`
let membershipId = ""
import type { AgentHistoryBackend, MemoryDocumentState, AgentMemoryMatch } from "./agent-memory/backend"
let jobs: typeof import("./agent-memory/jobs")
let memory: typeof import("./agent-memory/service")
let skills: typeof import("./agent-skills/service")
let suggestions: typeof import("./agent-memory/suggestions")
const previousFlags = { NOVA_AGENT_MEMORY_JOBS_ENABLED: process.env.NOVA_AGENT_MEMORY_JOBS_ENABLED, NOVA_AGENT_SKILLS_ENABLED: process.env.NOVA_AGENT_SKILLS_ENABLED }
const remote = new Map<string, { content: string; metadata: Record<string, string>; state: MemoryDocumentState }>()
let backendFails = false
let putCalls = 0
let latePut: (() => Promise<void>) | undefined
let searchResults: AgentMemoryMatch[] = []
const backend: AgentHistoryBackend = {
  storage: "hosted", configured: true,
  async state(_namespace, id) { if (backendFails) throw new Error("Offline"); return remote.get(id)?.state ?? "missing" },
  async put(_namespace, document) { putCalls++; await latePut?.(); if (backendFails) throw new Error("Offline"); remote.set(document.id, { ...document, state: "indexed" }); return { id: document.id } },
  async remove(_namespace, id) { if (backendFails) throw new Error("Offline"); remote.delete(id) },
  async clear(namespace) { if (backendFails) throw new Error("Offline"); for (const [id, item] of remote) if (`user:${item.metadata.userId}:agent:${item.metadata.agentId}` === namespace) remote.delete(id) },
  async search() { if (backendFails) throw new Error("Offline"); return searchResults },
}

integration("Phase 6 PostgreSQL acceptance", () => {
  beforeAll(async () => {
    const url = new URL(configured!)
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/^\/nova_phase6_test[A-Za-z0-9_-]*$/.test(url.pathname)) throw new Error("Use a disposable localhost database named nova_phase6_test*")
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
    organizationId = (await client.organization.create({ data: { name: "Phase 6 test", slug: `phase6-${crypto.randomUUID()}` } })).id
    await client.user.create({ data: { id: userId, name: "Lifecycle fixture", email: `${userId}@example.invalid` } })
    membershipId = (await client.organizationMembership.create({ data: { userId, organizationId } })).id
    process.env.NOVA_AGENT_MEMORY_JOBS_ENABLED = "1"
    process.env.NOVA_AGENT_SKILLS_ENABLED = "1"
    mock.module("@/inngest/client", () => ({ inngest: { send: async () => {} } }))
    mock.module("./agent-memory/hosted-backend", () => ({ hostedHistoryBackend: backend }))
    jobs = await import("./agent-memory/jobs")
    memory = await import("./agent-memory/service")
    skills = await import("./agent-skills/service")
    suggestions = await import("./agent-memory/suggestions")

  }, 60_000)

  afterAll(async () => {
    for (const [key, value] of Object.entries(previousFlags)) { if (value === undefined) delete process.env[key]; else process.env[key] = value }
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

  async function memoryFixture() {
    const { agent, session } = await fixture()
    const input = { userId, agentId: agent.id, sessionId: session.id, content: "Decision: ship a short research brief", memoryType: "decision" as const, source: "user" }
    return { agent, session, input }
  }
  async function runFixture() {
    const { agent, session } = await fixture()
    const run = await client.agentRun.create({ data: { agentSessionId: session.id, status: "executing" } })
    return { agent, session, run }
  }
  const initialSkill = { action: "install", name: "research", content: "Use citations and state uncertainty", source: "Owner review", requirements: [{ domain: "history", access: "read" }], reviewed: true }

  test("migration preserves facts and marks payload-less legacy jobs non-retryable", async () => {
    const { agent } = await fixture()
    await client.novaAgentFact.create({ data: { agentId: agent.id, content: "Keep concise", essential: true } })
    await sql.query('DROP TABLE nova_agent_memory_namespace_deletion; DROP TABLE nova_agent_skill_pin; DROP TABLE nova_agent_skill_version; DROP TABLE nova_agent_skill; DROP TABLE nova_agent_memory_suggestion; ALTER TABLE agent_run DROP COLUMN "skillsPinnedAt"; ALTER TABLE nova_agent_memory_link DROP COLUMN content, DROP COLUMN "deduplicationKey", DROP COLUMN attempt, DROP COLUMN "failureCount", DROP COLUMN "nextAttemptAt", DROP COLUMN "leaseToken", DROP COLUMN "leaseExpiresAt", DROP COLUMN "lastError", DROP COLUMN "deletedAt", DROP COLUMN "sourceRunId"')
    await sql.query('INSERT INTO nova_agent_memory_link (id, "organizationId", "ownerUserId", "agentId", "memoryType", source, status, "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())', ["legacy", organizationId, userId, agent.id, "conversation", "user", "queued"])
    await sql.query(await readFile(`${dbDirectory}/prisma/migrations/20261213030000_nova_agent_memory_skills/migration.sql`, "utf8"))
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: "legacy" } })).status).toBe("failed")
    await expect(jobs.retryMemoryJob(userId, agent.id, "legacy")).rejects.toThrow("no retry payload")
    expect(await client.novaAgentFact.count({ where: { agentId: agent.id, essential: true } })).toBe(1)
  })

  test("concurrent indexing requests persist one payload and one lease claimant", async () => {
    const { input } = await memoryFixture()
    const [first, second] = await Promise.all([jobs.enqueueAgentMemory(input), jobs.enqueueAgentMemory(input)])
    expect(first.jobId).toBe(second.jobId)
    const before = putCalls
    await Promise.all([jobs.processMemoryJob(first.jobId, backend), jobs.processMemoryJob(first.jobId, backend)])
    expect(putCalls - before).toBe(1)
    expect(await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: first.jobId } })).toMatchObject({ status: "indexed", attempt: 1, content: input.content })
  })

  test("provider outage keeps content, bounded backoff and manual retry without changing facts", async () => {
    const { agent, input } = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(input)
    backendFails = true
    try {
      for (let attempt = 0; attempt < 6; attempt++) {
        await client.novaAgentMemoryLink.update({ where: { id: queued.jobId }, data: { nextAttemptAt: new Date(0) } })
        await jobs.processMemoryJob(queued.jobId, backend)
      }
    } finally { backendFails = false }
    const failed = await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })
    expect(failed).toMatchObject({ status: "failed", content: input.content, failureCount: 6 })
    expect(failed.nextAttemptAt.getTime()).toBeGreaterThan(Date.now())
    await jobs.retryMemoryJob(userId, agent.id, queued.jobId)
    await jobs.processMemoryJob(queued.jobId, backend)
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).status).toBe("indexed")
    expect(await client.novaAgentFact.count({ where: { agentId: agent.id } })).toBe(0)
  })

  test("a lost add acknowledgement reconciles the stable remote ID instead of adding twice", async () => {
    const { input } = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(input)
    remote.set(`nova-history-${queued.jobId}`, { content: input.content, metadata: {}, state: "indexed" })
    await client.novaAgentMemoryLink.update({ where: { id: queued.jobId }, data: { status: "indexing", leaseToken: "killed-worker", leaseExpiresAt: new Date(0) } })
    const before = putCalls
    await jobs.processMemoryJob(queued.jobId, backend)
    expect(putCalls).toBe(before)
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).status).toBe("indexed")
  })

  test("accepted remote uploads are not called indexed until remote processing completes", async () => {
    const { input } = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(input)
    const id = `nova-history-${queued.jobId}`
    remote.set(id, { content: input.content, metadata: {}, state: "processing" })
    await jobs.processMemoryJob(queued.jobId, backend)
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).status).toBe("processing")
    remote.get(id)!.state = "indexed"
    await client.novaAgentMemoryLink.update({ where: { id: queued.jobId }, data: { nextAttemptAt: new Date(0) } })
    await jobs.processMemoryJob(queued.jobId, backend)
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).status).toBe("indexed")
  })

  test("deletion racing an in-flight upload retains a tombstone and removes the late document", async () => {
    const { agent, input } = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(input)
    let unblock!: () => void, entered!: () => void
    const started = new Promise<void>((resolve) => { entered = resolve })
    const blocked = new Promise<void>((resolve) => { unblock = resolve })
    latePut = async () => { entered(); await blocked }
    const worker = jobs.processMemoryJob(queued.jobId, backend)
    await started
    await memory.forgetAgentMemory({ userId, agentId: agent.id, documentId: queued.jobId })
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).content).toBeNull()
    unblock(); await worker; latePut = undefined
    await jobs.processMemoryJob(queued.jobId, backend)
    expect(remote.has(`nova-history-${queued.jobId}`)).toBe(false)
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).status).toBe("deleted")
    expect(await jobs.enqueueAgentMemory(input)).toEqual({ jobId: queued.jobId, status: "deleted" })
    searchResults = [{ id: "stale-chunk", content: input.content, metadata: { memoryLinkId: queued.jobId }, similarity: 1 }]
    expect(await memory.searchAgentMemory({ userId, agentId: agent.id, query: "Decision" })).toEqual([])
  })

  test("search provenance, retry controls and source references cannot cross agent ownership", async () => {
    const first = await memoryFixture(), other = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(first.input)
    await jobs.processMemoryJob(queued.jobId, backend)
    searchResults = [{ id: "chunk", content: first.input.content, metadata: { memoryLinkId: queued.jobId }, similarity: 1 }]
    expect((await memory.searchAgentMemory({ userId, agentId: first.agent.id, query: "Decision" }))[0]).toMatchObject({ id: queued.jobId, metadata: { sessionId: first.session.id } })
    expect(await memory.searchAgentMemory({ userId, agentId: other.agent.id, query: "Decision" })).toEqual([])
    await expect(jobs.enqueueAgentMemory({ ...other.input, sessionId: first.session.id })).rejects.toThrow("Source conversation")
    await expect(jobs.listMemoryJobs("foreign", first.agent.id)).rejects.toThrow()
    await expect(memory.forgetAgentMemory({ userId, agentId: other.agent.id, documentId: queued.jobId })).rejects.toThrow("not found")
  })

  test("agent and account deletion retain a durable namespace-erasure job after receipt cascades", async () => {
    const { agent, input } = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(input)
    await jobs.processMemoryJob(queued.jobId, backend)
    const namespace = `user:${userId}:agent:${agent.id}`
    await client.novaAgent.delete({ where: { id: agent.id } })
    expect(await client.novaAgentMemoryLink.count({ where: { id: queued.jobId } })).toBe(0)
    expect((await client.novaAgentMemoryNamespaceDeletion.findUniqueOrThrow({ where: { namespace } })).status).toBe("queued")
    const { eraseAgentMemoryNamespace } = await import("./agent-memory/namespace-deletion")
    await client.novaAgentMemoryNamespaceDeletion.update({ where: { namespace }, data: { nextAttemptAt: new Date(0) } })
    backendFails = true
    try { expect(await eraseAgentMemoryNamespace(namespace, backend)).toEqual({ status: "retry_pending" }) }
    finally { backendFails = false }
    await client.novaAgentMemoryNamespaceDeletion.update({ where: { namespace }, data: { nextAttemptAt: new Date(0) } })
    await eraseAgentMemoryNamespace(namespace, backend)
    expect(remote.has(`nova-history-${queued.jobId}`)).toBe(false)
    expect((await client.novaAgentMemoryNamespaceDeletion.findUniqueOrThrow({ where: { namespace } })).status).toBe("deleted")
    const deletedUser = `deleted-${crypto.randomUUID()}`
    await client.user.create({ data: { id: deletedUser, name: "Deleted", email: `${deletedUser}@example.invalid` } })
    const deletedAgent = await client.novaAgent.create({ data: { organizationId, ownerUserId: deletedUser, name: "Deleted", instructions: "Research" } })
    await client.user.delete({ where: { id: deletedUser } })
    expect(await client.novaAgentMemoryNamespaceDeletion.findUnique({ where: { namespace: `user:${deletedUser}:agent:${deletedAgent.id}` } })).not.toBeNull()
  })

  test("revoked memory access and a disabled worker never upload saved content", async () => {
    const { agent, input } = await memoryFixture()
    const queued = await jobs.enqueueAgentMemory(input)
    await client.novaAgent.update({ where: { id: agent.id }, data: { capabilities: { memory: "none" } } })
    const before = putCalls
    await jobs.processMemoryJob(queued.jobId, backend)
    process.env.NOVA_AGENT_MEMORY_JOBS_ENABLED = "0"
    try { expect(await jobs.processMemoryJob(queued.jobId, backend)).toEqual({ status: "disabled" }) }
    finally { process.env.NOVA_AGENT_MEMORY_JOBS_ENABLED = "1" }
    expect(putCalls).toBe(before)
    expect((await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: queued.jobId } })).lastError).toContain("permissions")
  })

  test("canonical completion and history enqueue commit together, independently of publishing", async () => {
    const { agent, session, run } = await runFixture()
    const { completeRun } = await import("./sessions/turn")
    const surface = await client.sessionSurface.create({ data: { agentSessionId: session.id, provider: "web", externalSurfaceId: session.id, surfaceKey: crypto.randomUUID() } })
    await completeRun({ runId: run.id, sessionId: session.id, surfaceId: surface.id, model: "fixture", body: "Confirmed result", history: { userId, agentId: agent.id, request: "Research" } })
    expect(await client.novaAgentMemoryLink.findUniqueOrThrow({ where: { deduplicationKey: `history:${run.id}` } })).toMatchObject({ status: "queued", sourceRunId: run.id, content: "User request:\nResearch\n\nAgent result:\nConfirmed result" })
    const second = await runFixture()
    await expect(client.$transaction(async (tx) => {
      await tx.agentRun.update({ where: { id: second.run.id }, data: { status: "completed" } })
      await jobs.persistCompletedHistory(tx, { userId, agentId: second.agent.id, sessionId: second.session.id, runId: second.run.id, request: "Research", result: "Partial commit" })
      throw new Error("worker transaction interrupted")
    })).rejects.toThrow()
    expect(await client.novaAgentMemoryLink.count({ where: { sourceRunId: second.run.id } })).toBe(0)
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: second.run.id } })).status).toBe("executing")
  })

  test("suggestions require review, remain nonessential, and cannot resurrect a deleted accepted fact", async () => {
    const { agent, session } = await fixture()
    const suggestion = await suggestions.suggestAgentMemory(userId, agent.id, session.id, { content: "Prefer short reports" })
    expect(await client.novaAgentFact.count({ where: { agentId: agent.id } })).toBe(0)
    await Promise.all([1, 2].map(() => suggestions.reviewMemorySuggestion(userId, agent.id, { id: suggestion.id, decision: "accept" })))
    expect(await client.novaAgentFact.count({ where: { agentId: agent.id } })).toBe(1)
    expect((await client.novaAgentFact.findFirstOrThrow({ where: { agentId: agent.id } })).essential).toBe(false)
    await client.novaAgentFact.deleteMany({ where: { agentId: agent.id } })
    await suggestions.reviewMemorySuggestion(userId, agent.id, { id: suggestion.id, decision: "accept" })
    expect(await client.novaAgentFact.count({ where: { agentId: agent.id } })).toBe(0)
  })

  test("skill updates and rollback preserve immutable run pins and require exact review", async () => {
    const { agent, session, run } = await runFixture()
    await expect(skills.mutateAgentSkill(userId, agent.id, { ...initialSkill, reviewed: false })).rejects.toThrow()
    const installed = await skills.mutateAgentSkill(userId, agent.id, initialSkill)
    await skills.pinAgentSkills(userId, agent.id, run.id)
    const staged = await skills.mutateAgentSkill(userId, agent.id, { action: "stage", skillId: installed.id, revision: installed.revision, content: "Write detailed reports", source: "Owner update", requirements: [] })
    expect(staged.activeVersion).toBe(1)
    const next = staged.versions[0]!
    await expect(skills.mutateAgentSkill(userId, agent.id, { action: "activate", skillId: staged.id, revision: staged.revision, versionId: next.id, hash: "a".repeat(64), reviewed: true })).rejects.toThrow("does not match")
    const activated = await skills.mutateAgentSkill(userId, agent.id, { action: "activate", skillId: staged.id, revision: staged.revision, versionId: next.id, hash: next.hash, reviewed: true })
    await skills.pinAgentSkills(userId, agent.id, run.id)
    expect((await skills.findPinnedSkills(userId, agent.id, run.id, "research"))[0]?.version).toBe(1)
    const future = await client.agentRun.create({ data: { agentSessionId: session.id, status: "executing" } })
    await skills.pinAgentSkills(userId, agent.id, future.id)
    expect((await skills.findPinnedSkills(userId, agent.id, future.id, "research"))[0]?.version).toBe(2)
    const original = activated.versions.find((version) => version.version === 1)!
    await skills.mutateAgentSkill(userId, agent.id, { action: "activate", skillId: activated.id, revision: activated.revision, versionId: original.id, hash: original.hash, reviewed: true })
    expect((await skills.findPinnedSkills(userId, agent.id, future.id, "research"))[0]?.version).toBe(2)
    const afterRollback = await client.agentRun.create({ data: { agentSessionId: session.id, status: "executing" } })
    await skills.pinAgentSkills(userId, agent.id, afterRollback.id)
    expect((await skills.findPinnedSkills(userId, agent.id, afterRollback.id, "research"))[0]?.version).toBe(1)
    expect((await client.novaAgentSkillVersion.findUniqueOrThrow({ where: { id: original.id } })).content).toBe(initialSkill.content)
  })

  test("skill disable and current permission revocation block loading already-pinned versions", async () => {
    const { agent, run } = await runFixture()
    const installed = await skills.mutateAgentSkill(userId, agent.id, initialSkill)
    await skills.pinAgentSkills(userId, agent.id, run.id)
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research")).toHaveLength(1)
    await client.novaAgent.update({ where: { id: agent.id }, data: { capabilities: { history: false } } })
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research")).toHaveLength(0)
    await client.novaAgent.update({ where: { id: agent.id }, data: { capabilities: {} } })
    await skills.mutateAgentSkill(userId, agent.id, { action: "disable", skillId: installed.id, revision: installed.revision })
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research")).toHaveLength(0)
    expect((await client.novaAgent.findUniqueOrThrow({ where: { id: agent.id } })).capabilities).toEqual({})
  })

  test("skill discovery filters host, mode and declared toolkits before returning text", async () => {
    const { agent, run } = await runFixture()
    await skills.mutateAgentSkill(userId, agent.id, { ...initialSkill, requirements: [{ domain: "integrations", access: "write", toolkit: "slack" }] })
    await skills.pinAgentSkills(userId, agent.id, run.id)
    const tool = { name: "SLACK_POST_MESSAGE", domain: "integrations" as const, access: "write" as const, toolkit: "slack" }
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research", { mode: "agent", tools: [] })).toHaveLength(0)
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research", { mode: "chat", tools: [tool] })).toHaveLength(0)
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research", { mode: "agent", tools: [{ ...tool, toolkit: "linear" }] })).toHaveLength(0)
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research", { mode: "agent", tools: [tool] })).toHaveLength(1)
  })

  test("empty pins cannot gain newly installed skills, and concurrent edits reject stale revisions", async () => {
    const { agent, run } = await runFixture()
    await skills.pinAgentSkills(userId, agent.id, run.id)
    const installed = await skills.mutateAgentSkill(userId, agent.id, initialSkill)
    await skills.pinAgentSkills(userId, agent.id, run.id)
    expect(await skills.findPinnedSkills(userId, agent.id, run.id, "research")).toHaveLength(0)
    const edits = await Promise.allSettled(["first", "second"].map((content) => skills.mutateAgentSkill(userId, agent.id, { action: "stage", skillId: installed.id, revision: installed.revision, content, source: "Review", requirements: [] })))
    expect(edits.filter((item) => item.status === "fulfilled")).toHaveLength(1)
    await expect(skills.listAgentSkills("foreign", agent.id)).rejects.toThrow()
    const other = await runFixture()
    await expect(skills.pinAgentSkills(userId, agent.id, other.run.id)).rejects.toThrow("unavailable")
  })
})
