/** Run alone against a disposable localhost database named nova_phase5_test*. */
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Pool } from "pg"
import { PrismaPg } from "@prisma/adapter-pg"
import { PrismaClient } from "../../../../packages/db/src/generated"

const configured = process.env.PHASE5_TEST_DATABASE_URL
const schema = `nova_phase5_${crypto.randomUUID().replaceAll("-", "")}`
const dbDirectory = fileURLToPath(new URL("../../../../packages/db/", import.meta.url))
const integration = configured ? describe : describe.skip
let client: PrismaClient
let sql: Pool
let organizationId = ""
const userId = `phase5-${crypto.randomUUID()}`
let membershipId = ""
let outputs: typeof import("./agents/background/outputs")
let admission: typeof import("./agents/background/admission")
let sessions: typeof import("./sessions/service")
let durable: typeof import("./harness/durable-store")
let maintenance: typeof import("./agents/background/maintenance")
let routines: typeof import("./routines/background")
let publicationFails = false
const previousFlag = process.env.NOVA_AGENT_BACKGROUND_ENABLED

integration("Phase 5 PostgreSQL acceptance", () => {
  beforeAll(async () => {
    const url = new URL(configured!)
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/^\/nova_phase5_test[A-Za-z0-9_-]*$/.test(url.pathname)) throw new Error("Use a disposable localhost database named nova_phase5_test*")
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
    organizationId = (await client.organization.create({ data: { name: "Phase 5 test", slug: `phase5-${crypto.randomUUID()}` } })).id
    await client.user.create({ data: { id: userId, name: "Lifecycle fixture", email: `${userId}@example.invalid` } })
    membershipId = (await client.organizationMembership.create({ data: { userId, organizationId } })).id
    process.env.NOVA_AGENT_BACKGROUND_ENABLED = "1"
    mock.module("@/inngest/client", () => ({ inngest: { send: async () => { if (publicationFails) throw new Error("Dispatch offline") } } }))
    mock.module("./routines/inference", () => ({ routineInference: async () => { throw new Error("Scheduling must not start inference") } }))
    outputs = await import("./agents/background/outputs")
    admission = await import("./agents/background/admission")
    sessions = await import("./sessions/service")
    durable = await import("./harness/durable-store")
    maintenance = await import("./agents/background/maintenance")
    routines = await import("./routines/background")

  }, 60_000)

  afterAll(async () => {
    if (previousFlag === undefined) delete process.env.NOVA_AGENT_BACKGROUND_ENABLED; else process.env.NOVA_AGENT_BACKGROUND_ENABLED = previousFlag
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

  async function admit() {
    const { agent, session } = await fixture()
    const input = { content: "Research the goal", provider: "supercode", model: "bound-model", mode: "chat" as const, references: [], localAttachments: [], machineSize: "default" as const, clientMessageId: crypto.randomUUID() }
    const events = await admission.admitBackgroundTurn(userId, session.id, agent, input)
    const runId = events?.find((event) => "runId" in event)?.runId
    if (!runId) throw new Error("Missing admission")
    return { agent, session, input, runId }
  }

  test("migration preserves profiles and starts schedule cursors without historic replay", async () => {
    const { agent } = await fixture()
    await sql.query('DROP TABLE nova_agent_output; ALTER TABLE agent_run DROP COLUMN "progressSummary", DROP COLUMN "waitingReason", DROP COLUMN "nextAction"; ALTER TABLE nova_agent_routine DROP COLUMN "missedSchedulePolicy", DROP COLUMN "scheduleCursorAt"')
    await sql.query(await readFile(`${dbDirectory}/prisma/migrations/20261213020000_nova_agent_background/migration.sql`, "utf8"))
    expect((await client.novaAgent.findUniqueOrThrow({ where: { id: agent.id } })).instructions).toBe("Cite evidence")
    expect(await client.novaAgentOutput.count()).toBe(0)
  })

  test("admission survives publication failure and two client retries create one pending task", async () => {
    publicationFails = true
    const { agent, session, input, runId } = await admit()
    await Promise.all([1, 2].map(() => admission.admitBackgroundTurn(userId, session.id, agent, input)))
    publicationFails = false
    expect(await client.agentRun.count({ where: { agentSessionId: session.id } })).toBe(1)
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBeNull()
    expect(await sessions.readQueuedDelivery(userId, session.id, runId)).toMatchObject({ content: input.content, model: "bound-model" })
    await expect(sessions.readQueuedDelivery("foreign", session.id, runId)).rejects.toThrow()
  })

  test("ordinary threads and disabled rollout never acquire agent background behavior", async () => {
    const { agent, session, input } = await admit()
    expect(await admission.admitBackgroundTurn(userId, session.id, null, input)).toBeNull()
    process.env.NOVA_AGENT_BACKGROUND_ENABLED = "0"
    expect(await admission.admitBackgroundTurn(userId, session.id, agent, input)).toBeNull()
    process.env.NOVA_AGENT_BACKGROUND_ENABLED = "1"
    expect(await client.agentRun.count({ where: { agentSessionId: session.id } })).toBe(1)
  })

  test("two dispatchers reuse one message and exactly one execution claimant", async () => {
    const { session, runId } = await admit()
    const claims = await Promise.allSettled([1, 2].map(async () => {
      await sessions.activateQueuedDelivery(userId, session.id, runId)
      return client.agentRun.updateMany({ where: { id: runId, status: "queued", cancellationAt: null }, data: { status: "executing", attempt: { increment: 1 } } })
    }))
    expect(claims.reduce((count, claim) => count + (claim.status === "fulfilled" ? claim.value.count : 0), 0)).toBe(1)
    expect(await client.agentSessionMessage.count({ where: { agentSessionId: session.id } })).toBe(1)
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: runId } })).attempt).toBe(1)
  })

  async function approvalFixture() {
    const admitted = await admit()
    await sessions.activateQueuedDelivery(userId, admitted.session.id, admitted.runId)
    await client.agentRun.update({ where: { id: admitted.runId }, data: { status: "executing" } })
    const store = durable.durableStore(admitted.session.id, admitted.runId)
    const hash = "a".repeat(64)
    const receipt = await store.reserve("primary:0", hash, "publish", { destination: "bound", text: "Exact output" })
    await durable.harnessCheckpoint(admitted.session.id, admitted.runId, { messages: [], tools: [], provider: "supercode", model: "bound-model", mode: "agent" }, admitted.input, false)
    await store.wait(receipt.id, "approval", { toolName: "publish", args: { destination: "bound", text: "Exact output" } })
    return { ...admitted, receipt, hash }
  }

  test("approval persists across observer reload, binds exact arguments, and can execute only once", async () => {
    const { session, runId, receipt, hash } = await approvalFixture()
    await expect(durable.resumeHarnessInput(userId, session.id, runId)).rejects.toThrow()
    await expect(durable.decideHarnessInteraction({ userId, sessionId: session.id, runId, invocationId: receipt.id, hash: "b".repeat(64), decision: "approve" })).rejects.toThrow()
    await durable.decideHarnessInteraction({ userId, sessionId: session.id, runId, invocationId: receipt.id, hash, decision: "approve" })
    expect(await durable.resumeHarnessInput(userId, session.id, runId)).toMatchObject({ model: "bound-model" })
    await client.agentRun.update({ where: { id: runId }, data: { status: "executing" } })
    const restarted = durable.durableStore(session.id, runId)
    expect(await restarted.claim(receipt.id)).toBe(true)
    await restarted.finish(receipt.id, { delivered: "once" })
    expect(await restarted.claim(receipt.id)).toBe(false)
  })

  test("expired approvals cancel pending actions and release capacity without running them", async () => {
    const { session, runId, receipt } = await approvalFixture()
    const activity = await client.agentActivity.findFirstOrThrow({ where: { runId, type: "harness_interaction" } })
    await client.agentActivity.update({ where: { id: activity.id }, data: { data: { ...(activity.data as object), expiresAt: new Date(Date.now() - 1000).toISOString() } } })
    await maintenance.expireAgentInteractions()
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe("cancelled")
    expect((await client.toolInvocation.findUniqueOrThrow({ where: { id: receipt.id } })).status).toBe("cancelled")
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBeNull()
  })

  test("an approval that expires while waiting for execution cannot authorize a late effect", async () => {
    const { session, runId, receipt, hash } = await approvalFixture()
    await durable.decideHarnessInteraction({ userId, sessionId: session.id, runId, invocationId: receipt.id, hash, decision: "approve" })
    const activity = await client.agentActivity.findFirstOrThrow({ where: { runId, type: "harness_interaction" } })
    await client.agentActivity.update({ where: { id: activity.id }, data: { data: { ...(activity.data as object), expiresAt: new Date(Date.now() - 1000).toISOString() } } })
    await client.agentRun.update({ where: { id: runId }, data: { status: "executing" } })
    await expect(durable.durableStore(session.id, runId).claim(receipt.id)).rejects.toThrow("Approval expired before execution")
    expect((await client.toolInvocation.findUniqueOrThrow({ where: { id: receipt.id } })).status).toBe("approved")
  })

  test("approval expiry preserves a hold if an earlier external effect is unconfirmed", async () => {
    const { session, runId } = await approvalFixture()
    await client.toolInvocation.create({ data: { runId, idempotencyKey: crypto.randomUUID(), toolName: "earlier-send", capability: "nova-harness:earlier-send", riskClass: "bound", normalizedArgsHash: "bound", arguments: {}, status: "executing" } })
    const activity = await client.agentActivity.findFirstOrThrow({ where: { runId, type: "harness_interaction" } })
    await client.agentActivity.update({ where: { id: activity.id }, data: { data: { ...(activity.data as object), expiresAt: new Date(Date.now() - 1000).toISOString() } } })
    await maintenance.expireAgentInteractions()
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: runId } })).status).toBe("uncertain")
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: session.id } })).activeRunId).toBe(runId)
    await expect(durable.resumeHarnessInput(userId, session.id, runId)).rejects.toThrow()
  })

  test("notification creation and delivery retries never duplicate output or execution", async () => {
    const { agent, session, runId } = await admit()
    await client.agentRun.update({ where: { id: runId }, data: { status: "completed", completedAt: new Date(), policySnapshot: { product: "bot-agent" } } })
    await client.agentActivity.create({ data: { agentSessionId: session.id, runId, sequence: 20, type: "response", status: "completed", body: "Confirmed result" } })
    await Promise.all([outputs.reconcileAgentOutputs(), outputs.reconcileAgentOutputs()])
    const receipt = await client.novaAgentOutput.findUniqueOrThrow({ where: { chatRunId: runId } })
    expect(receipt).toMatchObject({ body: "Confirmed result", status: "delivered", attempt: 1 })
    await outputs.reconcileAgentOutputs()
    expect(await client.novaAgentOutput.count({ where: { taskId: runId } })).toBe(1)
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: runId } })).attempt).toBe(0)
    expect((await outputs.listAgentOutputs(userId, agent.id))[0]?.readAt).toBeNull()
    await expect(outputs.readAgentOutput("foreign", agent.id, receipt.id)).rejects.toThrow()
    await outputs.readAgentOutput(userId, agent.id, receipt.id)
    expect((await outputs.listAgentOutputs(userId, agent.id))[0]?.readAt).toBeString()
  })

  test("a persisted pending output recovers delivery after restart without another execution", async () => {
    const { agent, session, runId } = await admit()
    await client.agentRun.update({ where: { id: runId }, data: { status: "completed", attempt: 1 } })
    await client.novaAgentOutput.create({ data: { agentId: agent.id, ownerUserId: userId, sessionId: session.id, taskId: runId, source: "chat", chatRunId: runId, deduplicationKey: `chat:${runId}:in_app`, title: "Persisted result", body: "Effect already completed" } })
    await outputs.reconcileAgentOutputs()
    await outputs.reconcileAgentOutputs()
    expect((await client.novaAgentOutput.findUniqueOrThrow({ where: { chatRunId: runId } }))).toMatchObject({ status: "delivered", attempt: 1, readAt: null })
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: runId } })).attempt).toBe(1)
  })

  async function routineFixture() {
    const { agent } = await fixture()
    const routine = await client.novaAgentRoutine.create({ data: { organizationId, ownerUserId: userId, agentId: agent.id, name: "Morning goal", instructions: "Research selected topics", hour: 9, minute: 0, timezone: "UTC" } })
    const run = await client.novaAgentRoutineRun.create({ data: { routineId: routine.id, deliveryId: crypto.randomUUID(), status: "running", claimToken: "claim", leaseExpiresAt: new Date(Date.now() + 60_000) } })
    return { agent, routine, run }
  }

  test("routine admission is atomic, retry-safe and uses the same durable agent queue", async () => {
    const { routine, run } = await routineFixture()
    const results = await Promise.allSettled([1, 2].map(() => routines.admitRoutineTask(run.id, "claim")))
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    const stored = await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id }, include: { agentSession: { include: { runs: true } } } })
    expect(stored.status).toBe("dispatched")
    expect(stored.agentSession?.runs).toHaveLength(1)
    const task = stored.agentSession!.runs[0]!
    expect(await sessions.readQueuedDelivery(userId, task.agentSessionId, task.id)).toMatchObject({ mode: "agent" })
    await client.agentRun.update({ where: { id: task.id }, data: { status: "completed", completedAt: new Date() } })
    await client.agentActivity.create({ data: { agentSessionId: task.agentSessionId, runId: task.id, sequence: 10, type: "response", status: "completed", body: "Morning brief" } })
    await outputs.reconcileAgentOutputs()
    expect(await client.novaAgentOutput.count({ where: { sessionId: task.agentSessionId } })).toBe(1)
    expect((await client.novaAgentOutput.findUniqueOrThrow({ where: { routineRunId: run.id } })).source).toBe("routine")
    expect((await client.novaAgentRoutine.findUniqueOrThrow({ where: { id: routine.id } })).lastRunAt).toBeInstanceOf(Date)
  })

  test("routine cancellation propagates to its queued hosted task", async () => {
    const { agent, run } = await routineFixture()
    const task = await routines.admitRoutineTask(run.id, "claim")
    const { deleteRoutine } = await import("./routines/service")
    await expect(deleteRoutine(userId, agent.id, run.routineId)).rejects.toThrow("Cancel or review")
    const { cancelAgentTask } = await import("./agents/task-control")
    expect(await cancelAgentTask(userId, agent.id, run.id, "routine")).toEqual({ status: "cancelled" })
    await routines.reconcileDispatchedRoutines()
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("cancelled")
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: task.runId } })).status).toBe("cancelled")
  })

  test("reviewing routine uncertainty releases both task and schedule holds atomically", async () => {
    const { run } = await routineFixture()
    const admitted = await routines.admitRoutineTask(run.id, "claim")
    await client.agentRun.update({ where: { id: admitted.runId }, data: { status: "uncertain", completedAt: new Date() } })
    await client.agentSession.update({ where: { id: admitted.sessionId }, data: { activeRunId: admitted.runId } })
    await routines.reconcileDispatchedRoutines()
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("uncertain")
    const { resolveTurnClaim } = await import("./sessions/recovery")
    await resolveTurnClaim(userId, admitted.sessionId, admitted.runId)
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("reviewed")
    expect((await client.agentSession.findUniqueOrThrow({ where: { id: admitted.sessionId } })).activeRunId).toBeNull()
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: admitted.runId } })).status).toBe("interrupted")
  })

  test("two schedulers commit one latest missed slot and never replay a backlog", async () => {
    const { routine, run } = await routineFixture()
    await client.novaAgentRoutineRun.delete({ where: { id: run.id } })
    await client.novaAgentRoutine.update({ where: { id: routine.id }, data: { missedSchedulePolicy: "run_once", scheduleCursorAt: new Date("2026-01-01T00:00Z") } })
    const { reconcileRoutines } = await import("./routines/runner")
    const now = new Date("2026-12-13T10:00Z")
    await Promise.all([reconcileRoutines(now), reconcileRoutines(now)])
    await reconcileRoutines(now)
    expect(await client.novaAgentRoutineRun.count({ where: { routineId: routine.id } })).toBe(1)
    expect((await client.novaAgentRoutineRun.findFirstOrThrow({ where: { routineId: routine.id } })).deliveryId).toBe("schedule:2026-12-13:09:00:UTC")
  })

  test("provider recovery supersedes old run-once slots while preserving any started work", async () => {
    const { routine, run } = await routineFixture()
    await client.novaAgentRoutine.update({ where: { id: routine.id }, data: { missedSchedulePolicy: "run_once" } })
    const admitted = await routines.admitRoutineTask(run.id, "claim")
    await client.novaAgentRoutineRun.update({ where: { id: run.id }, data: { deliveryId: "schedule:older", createdAt: new Date(Date.now() - 86_400_000) } })
    const latest = await client.novaAgentRoutineRun.create({ data: { routineId: routine.id, deliveryId: "schedule:latest" } })
    const { expireMissedRoutineTasks } = await import("./routines/missed-task")
    await expireMissedRoutineTasks(new Date(), { taskId: admitted.runId })
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: admitted.runId } })).status).toBe("cancelled")
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: latest.id } })).status).toBe("queued")
    // Running effects never become eligible for supersession.
    await client.agentRun.update({ where: { id: admitted.runId }, data: { status: "executing", attempt: 1 } })
    await client.novaAgentRoutineRun.update({ where: { id: run.id }, data: { status: "dispatched" } })
    await expireMissedRoutineTasks(new Date(), { taskId: admitted.runId })
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: admitted.runId } })).status).toBe("executing")
  })

  test("skip discards overdue scheduled work before it can use a recovered host", async () => {
    const { run } = await routineFixture()
    const admitted = await routines.admitRoutineTask(run.id, "claim")
    await client.novaAgentRoutineRun.update({ where: { id: run.id }, data: { deliveryId: "schedule:missed", createdAt: new Date(Date.now() - 600_000) } })
    const { expireMissedRoutineTasks } = await import("./routines/missed-task")
    await expireMissedRoutineTasks(new Date(), { taskId: admitted.runId })
    expect((await client.agentRun.findUniqueOrThrow({ where: { id: admitted.runId } })).status).toBe("cancelled")
    expect((await client.novaAgentRoutineRun.findUniqueOrThrow({ where: { id: run.id } })).reason).toContain("Missed schedule skipped")
  })
})
