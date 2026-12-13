/** Run alone against a disposable localhost database named nova_phase3_test*. */
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../../../../packages/db/src/generated"

const configured = process.env.PHASE3_TEST_DATABASE_URL
const schema = `nova_phase3_${crypto.randomUUID().replaceAll("-", "")}`
const dbDirectory = fileURLToPath(new URL("../../../../packages/db/", import.meta.url))
const integration = configured ? describe : describe.skip
let client: PrismaClient
let sql: Pool
let organizationId = ""
const userId = `phase3-${crypto.randomUUID()}`
let membershipId = ""
let activateQueuedDelivery: typeof import("./sessions/service").activateQueuedDelivery
let readQueuedDelivery: typeof import("./sessions/service").readQueuedDelivery
let postSessionMessage: typeof import("./sessions/service").postSessionMessage
let claimRoutineRun: typeof import("./routines/lifecycle").claimRoutineRun
let reconcileRoutineClaims: typeof import("./routines/lifecycle").reconcileRoutineClaims
let reconcileTurnClaims: typeof import("./sessions/recovery").reconcileTurnClaims

integration("Phase 3 PostgreSQL acceptance", () => {
  beforeAll(async () => {
    const url = new URL(configured!)
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/^\/nova_phase3_test[A-Za-z0-9_-]*$/.test(url.pathname)) throw new Error("Use a disposable localhost database named nova_phase3_test*")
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
    organizationId = (await client.organization.create({ data: { name: "Phase 3 test", slug: `phase3-${crypto.randomUUID()}` } })).id
    await client.user.create({ data: { id: userId, name: "Lifecycle fixture", email: `${userId}@example.invalid` } })
    membershipId = (await client.organizationMembership.create({ data: { userId, organizationId } })).id
    ;({ postSessionMessage, activateQueuedDelivery, readQueuedDelivery } = await import("./sessions/service"))
    ;({ claimRoutineRun, reconcileRoutineClaims } = await import("./routines/lifecycle"))
    ;({ reconcileTurnClaims } = await import("./sessions/recovery"))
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

  test("migration preserves file bindings and clears ambiguous legacy runtime IDs", async () => {
    const { session } = await fixture()
    const binding = { workspaceId: "workspace", projectId: "project", sourceRef: "main", baseSha: "", mode: "current" }
    await client.agentSession.update({ where: { id: session.id }, data: { localWorkspaceBinding: { ...binding, providerSession: { nativeThread: "untagged-vendor-id" } } } })
    await sql.query('ALTER TABLE nova_agent_routine_run DROP COLUMN "claimToken", DROP COLUMN "cancellationAt", DROP COLUMN "startedAt", DROP COLUMN "leaseExpiresAt", DROP COLUMN "attempt"; ALTER TABLE agent_session DROP COLUMN "providerSessionBindings"; ALTER TABLE agent_run DROP COLUMN "executionLeaseExpiresAt", DROP COLUMN "attempt"; ALTER TABLE nova_agent DROP COLUMN "executionHost";')
    for (const migration of ["20261212000000_nova_routine_leases", "20261212010000_nova_agent_hosts"]) {
      await sql.query(await readFile(`${dbDirectory}/prisma/migrations/${migration}/migration.sql`, "utf8"))
    }
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).localWorkspaceBinding).toEqual(binding)
  })

  test("simultaneous clients cannot create conflicting writers for one agent", async () => {
    const { agent, session } = await fixture()
    const other = await client.agentSession.create({ data: { organizationId, initiatorMembershipId: membershipId, agentId: agent.id, objective: "Other tab" } })
    const results = await Promise.allSettled([session.id, other.id].map((sessionId) => postSessionMessage({ userId, sessionId, content: "Task", clientMessageId: crypto.randomUUID() })))
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1)
    expect(await client.agentRun.count({ where: { agentSession: { agentId: agent.id } } })).toBe(1)
  })

  test("a lost routine worker leaves an uncertain held delivery, never a replay", async () => {
    const { agent } = await fixture()
    const routine = await client.novaAgentRoutine.create({ data: { organizationId, ownerUserId: userId, agentId: agent.id, name: "Brief", instructions: "Research", hour: 9, minute: 0, timezone: "UTC" } })
    const run = await client.novaAgentRoutineRun.create({ data: { routineId: routine.id, deliveryId: "crash-fixture" } })
    const claims = await Promise.all([claimRoutineRun(run.id, "worker-a", new Date()), claimRoutineRun(run.id, "worker-b", new Date())])
    expect(claims.filter((claim) => claim === "claimed")).toHaveLength(1)
    // No worker closeout occurs: reconcile the durable state after its lease.
    await reconcileRoutineClaims(new Date(Date.now() + 360_000))
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("uncertain")
    expect(await claimRoutineRun(run.id, "restarted-worker", new Date())).toBe("replayed")
  })

  test("queued delivery activation has one inference claimant and includes intervening results", async () => {
    const { session } = await fixture()
    const first = await postSessionMessage({ userId, sessionId: session.id, content: "First task", clientMessageId: crypto.randomUUID() })
    const queued = await postSessionMessage({ userId, sessionId: session.id, content: "Original queued task", clientMessageId: crypto.randomUUID(), deliveryRequest: { content: "Original queued task", provider: "supercode", model: "selected", mode: "chat" } })
    if (!first || !queued) throw new Error("Missing fixture delivery")
    expect(queued.queued).toBe(true)
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBe(first.runId)
    await expect(readQueuedDelivery("someone-else", session.id, queued.runId)).rejects.toThrow("unavailable")
    await client.$transaction(async (tx) => {
      await tx.agentRun.update({ where: { id: first.runId }, data: { status: "completed" } })
      const sequence = await tx.agentSession.update({ where: { id: session.id }, data: { activeRunId: null, nextSequence: { increment: 1 } } })
      await tx.agentActivity.create({ data: { agentSessionId: session.id, runId: first.runId, sequence: sequence.nextSequence - 1, type: "response", status: "completed", body: "First task finished with receipt 123" } })
    })
    const claims = await Promise.allSettled([1, 2].map(async () => {
      const delivery = await activateQueuedDelivery(userId, session.id, queued.runId)
      return client.agentRun.updateMany({ where: { id: delivery.runId, status: "queued" }, data: { status: "gathering_context", executionLeaseExpiresAt: new Date(Date.now() + 600_000), attempt: { increment: 1 } } })
    }))
    expect(claims.reduce((count, result) => count + (result.status === "fulfilled" ? result.value.count : 0), 0)).toBe(1)
    expect(await client.agentSessionMessage.count({ where: { agentSessionId: session.id } })).toBe(2)
    mock.module("./agent-memory/service", () => ({ searchAgentMemory: async () => [], rememberAgentMemory: async () => null }))
    const { buildTurnContext } = await import("./sessions/turn")
    const latest = await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })
    const context = await buildTurnContext(userId, session.id, latest.nextSequence - 1, queued.message.content, "high", "chat", queued.message.sequence)
    expect(context.messages.at(-1)).toEqual({ role: "user", content: "Original queued task" })
    expect(context.messages.some((message) => typeof message.content === "string" && message.content.includes("receipt 123"))).toBe(true)
    expect(context.messages.filter((message) => message.content === "Original queued task")).toHaveLength(1)
  })

  test("pre-inference worker loss releases reservations without expiring pending deliveries", async () => {
    const { session } = await fixture()
    const held = await postSessionMessage({ userId, sessionId: session.id, content: "Reserved", clientMessageId: crypto.randomUUID(), deliveryRequest: { content: "Reserved", provider: "supercode" } })
    const pending = await postSessionMessage({ userId, sessionId: session.id, content: "Pending", clientMessageId: crypto.randomUUID(), deliveryRequest: { content: "Pending", provider: "supercode" } })
    if (!held || !pending) throw new Error("Missing fixture delivery")
    await client.agentRun.updateMany({ where: { agentSessionId: session.id }, data: { updatedAt: new Date(Date.now() - 700_000) } })
    expect(await reconcileTurnClaims(new Date(), { sessionId: session.id, userId })).toBe(1)
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBeNull()
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: pending.runId } })).status).toBe("queued")
    expect((await activateQueuedDelivery(userId, session.id, held.runId)).message.content).toBe("Reserved")
  })

  test("cancelling a queued delivery cannot clear another task’s active reservation", async () => {
    const { session } = await fixture()
    const active = await postSessionMessage({ userId, sessionId: session.id, content: "Active", clientMessageId: crypto.randomUUID() })
    const pending = await postSessionMessage({ userId, sessionId: session.id, content: "Pending", clientMessageId: crypto.randomUUID(), deliveryRequest: { content: "Pending", provider: "supercode" } })
    if (!active || !pending) throw new Error("Missing fixture delivery")
    await client.agentRun.update({ where: { id: pending.runId }, data: { cancellationAt: new Date() } })
    await reconcileTurnClaims(new Date(), { sessionId: session.id, userId })
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: pending.runId } })).status).toBe("cancelled")
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBe(active.runId)
  })

  test("host binding survives profile edits and rejects offline/revoked device state", async () => {
    const { agent } = await fixture()
    const { updateAgent } = await import("./agents/service")
    const { requireConnectedComputer } = await import("./desktop-control/connected-computers")
    const device = await client.desktopDevice.create({ data: { organizationId, userId, devicePublicId: crypto.randomUUID(), displayName: "Fixture desktop", status: "cua-enabled", lastSeenAt: new Date() } })
    await updateAgent(userId, agent.id, { executionHost: { kind: "desktop", deviceId: device.id } })
    expect((await updateAgent(userId, agent.id, { name: "Renamed" })).executionHost).toEqual({ kind: "desktop", deviceId: device.id })
    expect((await requireConnectedComputer(userId, device.id)).id).toBe(device.id)
    await client.desktopDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date(Date.now() - 60_000) } })
    await expect(requireConnectedComputer(userId, device.id)).rejects.toThrow("offline")
    await client.desktopDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date(), revokedAt: new Date() } })
    await expect(requireConnectedComputer(userId, device.id)).rejects.toThrow("offline")
    await expect(updateAgent(userId, agent.id, { executionHost: { kind: "desktop", deviceId: device.id } })).rejects.toThrow("owned by your account")
  })

  test("task controls distinguish queued cancellation, live stop requests and uncertainty review", async () => {
    const { agent, session } = await fixture()
    const { cancelAgentTask } = await import("./agents/task-control")
    const first = await postSessionMessage({ userId, sessionId: session.id, content: "First", clientMessageId: crypto.randomUUID() })
    const pending = await postSessionMessage({ userId, sessionId: session.id, content: "Pending", clientMessageId: crypto.randomUUID(), deliveryRequest: { content: "Pending" } })
    if (!first || !pending) throw new Error("Missing fixture delivery")
    expect(await cancelAgentTask(userId, agent.id, pending.runId, "chat")).toEqual({ status: "cancelled" })
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBe(first.runId)
    await client.agentRun.update({ where: { id: first.runId }, data: { status: "executing" } })
    expect(await cancelAgentTask(userId, agent.id, first.runId, "chat")).toEqual({ status: "cancellation_requested" })
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: first.runId } })).cancellationAt).not.toBeNull()
    await client.agentRun.update({ where: { id: first.runId }, data: { status: "uncertain" } })
    await expect(cancelAgentTask(userId, agent.id, first.runId, "chat")).rejects.toThrow("Review the uncertain")
    const routine = await client.novaAgentRoutine.create({ data: { organizationId, ownerUserId: userId, agentId: agent.id, name: "Routine cancel", instructions: "Fixture", hour: 9, minute: 0, timezone: "UTC" } })
    const queued = await client.novaAgentRoutineRun.create({ data: { routineId: routine.id, deliveryId: "cancel-queued" } })
    expect(await cancelAgentTask(userId, agent.id, queued.id, "routine")).toEqual({ status: "cancelled" })
    const running = await client.novaAgentRoutineRun.create({ data: { routineId: routine.id, deliveryId: "cancel-running", status: "running" } })
    expect(await cancelAgentTask(userId, agent.id, running.id, "routine")).toEqual({ status: "cancellation_requested" })
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: running.id } })).cancellationAt).not.toBeNull()
  })

  test("cancellation of an input wait releases the thread without needing a live worker", async () => {
    const { agent, session } = await fixture()
    const { cancelAgentTask } = await import("./agents/task-control")
    const run = await client.agentRun.create({ data: { agentSessionId: session.id, status: "awaiting_input" } })
    await client.agentSession.update({ where: { id: session.id }, data: { activeRunId: run.id } })
    const invocation = await client.toolInvocation.create({ data: { runId: run.id, idempotencyKey: crypto.randomUUID(), toolName: "question", capability: "nova-harness:question", riskClass: "read", normalizedArgsHash: "fixture", arguments: {}, status: "awaiting_input" } })
    expect(await cancelAgentTask(userId, agent.id, run.id, "chat")).toEqual({ status: "cancelled" })
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBeNull()
    expect((await client.toolInvocation.findUniqueOrThrow({ where: { id: invocation.id } })).status).toBe("cancelled")
  })

  test("local turn reload preserves canonical history and requires review before replacement work", async () => {
    const { session } = await fixture()
    const { startLocalTurn, finishLocalTurn } = await import("./sessions/local-turn")
    const { resolveTurnClaim } = await import("./sessions/recovery")
    const started = await startLocalTurn(userId, session.id, { content: "Local task before reload", clientMessageId: crypto.randomUUID(), model: "fixture-cli", mode: "chat" })
    if (started.replayed) throw new Error("Unexpected local replay")
    expect(started.prompt).toContain("Reviewer")
    // Reload loses the browser observer but does not resubmit its request.
    await reconcileTurnClaims(new Date(Date.now() + 700_000), { sessionId: session.id, userId })
    expect(await client.agentSessionMessage.count({ where: { agentSessionId: session.id } })).toBe(1)
    await expect(finishLocalTurn(userId, session.id, { runId: started.runId, token: started.token, body: "Late result", completed: true })).rejects.toThrow("already resolved")
    await resolveTurnClaim(userId, session.id, started.runId)
    const next = await startLocalTurn(userId, session.id, { content: "New request after review", clientMessageId: crypto.randomUUID(), model: "fixture-cli", mode: "chat" })
    if (next.replayed) throw new Error("Unexpected replacement replay")
    await finishLocalTurn(userId, session.id, { runId: next.runId, token: next.token, body: "Confirmed new result", completed: true })
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBeNull()
    expect(await client.agentSessionMessage.count({ where: { agentSessionId: session.id } })).toBe(2)
    expect(await client.agentActivity.count({ where: { runId: next.runId, type: "response" } })).toBe(1)
  })

  test("SIGKILL after an external effect produces uncertainty without replaying that effect", async () => {
    const { agent } = await fixture()
    const routine = await client.novaAgentRoutine.create({ data: { organizationId, ownerUserId: userId, agentId: agent.id, name: "Killed worker", instructions: "Fixture", hour: 9, minute: 0, timezone: "UTC" } })
    const run = await client.novaAgentRoutineRun.create({ data: { routineId: routine.id, deliveryId: "killed-fixture" } })
    await sql.query("CREATE TABLE IF NOT EXISTS phase3_effect (delivery_id TEXT NOT NULL)")
    const workerUrl = new URL(configured!)
    workerUrl.searchParams.set("schema", schema)
    const worker = Bun.spawn([process.execPath, fileURLToPath(new URL("./test-fixtures/phase3-worker.ts", import.meta.url)), run.id], { env: { ...process.env, PHASE3_TEST_DATABASE_URL: workerUrl.toString() }, stdout: "pipe", stderr: "pipe" })
    try {
      const reader = worker.stdout.getReader()
      const timeout = AbortSignal.timeout(5000)
      let output = ""
      while (!output.includes("effect-applied")) {
        timeout.throwIfAborted()
        const chunk = await Promise.race([reader.read(), new Promise<never>((_, reject) => timeout.addEventListener("abort", () => reject(new Error("Worker fixture timed out")), { once: true }))])
        if (chunk.done) throw new Error(`Worker exited before its effect: ${await new Response(worker.stderr).text()}`)
        output += new TextDecoder().decode(chunk.value)
      }
      reader.releaseLock()
      worker.kill("SIGKILL")
      await worker.exited
      await reconcileRoutineClaims(new Date(Date.now() + 360_000))
      expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("uncertain")
      expect(await claimRoutineRun(run.id, "replacement-worker", new Date())).toBe("replayed")
      expect((await sql.query("SELECT count(*)::int AS count FROM phase3_effect WHERE delivery_id = $1", [run.id])).rows[0].count).toBe(1)
    } finally { worker.kill("SIGKILL"); await worker.exited }
  }, 15_000)

  test("expired hosted turn remains held for owner reconciliation", async () => {
    const { session } = await fixture()
    const posted = await postSessionMessage({ userId, sessionId: session.id, content: "Task", clientMessageId: crypto.randomUUID() })
    if (!posted) throw new Error("Missing fixture delivery")
    await client.agentRun.update({ where: { id: posted.runId }, data: { status: "executing", executionLeaseExpiresAt: new Date(Date.now() - 1) } })
    await reconcileTurnClaims()
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: posted.runId } })).status).toBe("uncertain")
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBe(posted.runId)
  })
})
