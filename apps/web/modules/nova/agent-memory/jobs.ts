import prisma, { type Prisma } from "@super/db"
import { z } from "zod"
import { inngest } from "@/inngest/client"
import { stableHash } from "../harness/durable"
import { agentCapabilities } from "../agents/capabilities"
import { agentError } from "../agents/service"
import { ownedMemoryAgent } from "./ownership"
import { namespaceFor, type AgentHistoryBackend } from "./backend"
import { hostedHistoryBackend } from "./hosted-backend"

export const memoryJobInput = z.object({
  userId: z.string().min(1), agentId: z.string().min(1), content: z.string().trim().min(1).max(20_000),
  memoryType: z.enum(["conversation", "preference", "instruction", "project", "repository", "decision", "task-result", "error-pattern"]),
  source: z.string().trim().min(1).max(80), sessionId: z.string().min(1).max(128).optional(), taskId: z.string().min(1).max(128).optional(),
}).strict()
export type MemoryJobInput = z.infer<typeof memoryJobInput>
export const memoryJobsEnabled = (): boolean => process.env.NOVA_AGENT_MEMORY_JOBS_ENABLED === "1"
const LEASE_MS = 120_000
const MAX_FAILURES = 6
const retryDelay = (failures: number): number => Math.min(3_600_000, 30_000 * 2 ** Math.min(failures, 7))

/** The completed result and its indexing payload commit in the same transaction. */
export async function persistCompletedHistory(tx: Prisma.TransactionClient, input: { userId: string; agentId: string; sessionId: string; runId: string; request: string; result: string }) {
  const agent = await tx.novaAgent.findFirst({ where: { id: input.agentId, ownerUserId: input.userId, status: "active", organization: { memberships: { some: { userId: input.userId, status: "active" } } } }, select: { organizationId: true, capabilities: true } })
  if (!agent || agentCapabilities(agent.capabilities).memory !== "write") return
  if (!await tx.agentRun.findFirst({ where: { id: input.runId, agentSessionId: input.sessionId, agentSession: { agentId: input.agentId, initiatorMembership: { userId: input.userId, status: "active" } } }, select: { id: true } })) throw agentError("History source task is unavailable", 409)
  await tx.novaAgentMemoryLink.createMany({ skipDuplicates: true, data: [{ organizationId: agent.organizationId, ownerUserId: input.userId, agentId: input.agentId, sessionId: input.sessionId, taskId: input.runId, sourceRunId: input.runId, memoryType: "task-result", source: "agent", content: `User request:\n${input.request.slice(0, 2000)}\n\nAgent result:\n${input.result.slice(0, 4000)}`, deduplicationKey: `history:${input.runId}` }] })
}

export async function publishMemoryJob(jobId: string): Promise<void> {
  if (!memoryJobsEnabled()) return
  try { await inngest.send({ name: "nova/agent-memory.index", data: { jobId } }) }
  catch { console.warn("[nova/memory] Index dispatch deferred", { jobId }) }
}

export async function enqueueAgentMemory(raw: MemoryJobInput) {
  const input = memoryJobInput.parse(raw)
  const agent = await ownedMemoryAgent(input.userId, input.agentId)
  if (input.sessionId && !await prisma.agentSession.findFirst({ where: { id: input.sessionId, agentId: input.agentId, initiatorMembership: { userId: input.userId, status: "active" } }, select: { id: true } })) throw agentError("Source conversation not found", 404)
  if (input.taskId && !await prisma.agentRun.findFirst({ where: { id: input.taskId, ...(input.sessionId ? { agentSessionId: input.sessionId } : {}), agentSession: { agentId: input.agentId, initiatorMembership: { userId: input.userId, status: "active" } } }, select: { id: true } })) throw agentError("Source task not found", 404)
  const deduplicationKey = input.taskId && input.memoryType === "task-result" ? `history:${input.taskId}` : stableHash(input)
  await prisma.novaAgentMemoryLink.createMany({ skipDuplicates: true, data: [{ organizationId: agent.organizationId, ownerUserId: input.userId, agentId: input.agentId, sessionId: input.sessionId, taskId: input.taskId, sourceRunId: input.taskId, memoryType: input.memoryType, source: input.source, content: input.content, deduplicationKey }] })
  const row = await prisma.novaAgentMemoryLink.findUniqueOrThrow({ where: { deduplicationKey }, select: { id: true, status: true } })
  await publishMemoryJob(row.id)
  return { jobId: row.id, status: row.status }
}

/** Immutable payloads, stable remote IDs, fenced closeout, and retained tombstones. */
export async function processMemoryJob(jobId: string, backend: AgentHistoryBackend = hostedHistoryBackend) {
  if (!memoryJobsEnabled()) return { status: "disabled" }
  const now = new Date(), token = crypto.randomUUID()
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM nova_agent_memory_link WHERE id = ${jobId} FOR UPDATE`
    const current = await tx.novaAgentMemoryLink.findUnique({ where: { id: jobId }, include: { agent: true } })
    if (!current || !["queued", "indexing", "processing", "deleting"].includes(current.status) || current.nextAttemptAt > now || (current.leaseExpiresAt && current.leaseExpiresAt > now)) return null
    // Deletion is permitted after access revocation; new uploads are not.
    if (!current.deletedAt && (current.agent.status !== "active" || agentCapabilities(current.agent.capabilities).memory !== "write")) {
      await tx.novaAgentMemoryLink.update({ where: { id: jobId }, data: { lastError: "Indexing paused by the agent’s current memory permissions", nextAttemptAt: new Date(now.getTime() + 60_000) } })
      return null
    }
    await tx.novaAgentMemoryLink.update({ where: { id: jobId }, data: { leaseToken: token, leaseExpiresAt: new Date(now.getTime() + LEASE_MS), attempt: { increment: 1 }, status: current.deletedAt ? "deleting" : "indexing" } })
    return current
  })
  if (!row) return { status: "waiting" }
  const scope = namespaceFor(row.ownerUserId, row.agentId)
  const remoteId = row.supermemoryDocumentId ?? `nova-history-${row.id}`
  try {
    if (!backend.configured) throw new Error("Hosted history search is not configured")
    if (row.deletedAt) {
      await backend.remove(scope, remoteId)
      await prisma.novaAgentMemoryLink.updateMany({ where: { id: jobId, leaseToken: token, deletedAt: { not: null } }, data: { status: "deleted", content: null, leaseToken: null, leaseExpiresAt: null, lastError: null, failureCount: 0 } })
      return { status: "deleted" }
    }
    const currentAgent = await ownedMemoryAgent(row.ownerUserId, row.agentId)
    if (agentCapabilities(currentAgent.capabilities).memory !== "write") throw new Error("Memory permission changed before indexing")
    // Reconcile a lost add response before re-uploading the same immutable ID.
    let state = await backend.state(scope, remoteId)
    if (state === "missing" || state === "failed") {
      if (!row.content) throw new Error("Original payload unavailable; open the source conversation")
      await backend.put(scope, { id: remoteId, content: row.content, metadata: { memoryLinkId: row.id, userId: row.ownerUserId, agentId: row.agentId, sessionId: row.sessionId ?? "", taskId: row.taskId ?? "", memoryType: row.memoryType, source: row.source } })
      state = await backend.state(scope, remoteId)
    }
    if (state === "failed") throw new Error("Hosted indexing failed; source content remains available for retry")
    const status = state === "indexed" ? "indexed" : "processing"
    const committed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM nova_agent_memory_link WHERE id = ${jobId} FOR UPDATE`
      const current = await tx.novaAgentMemoryLink.findUniqueOrThrow({ where: { id: jobId } })
      if (current.leaseToken !== token) return "superseded"
      await tx.novaAgentMemoryLink.updateMany({ where: { id: jobId, leaseToken: token }, data: { supermemoryDocumentId: remoteId, status: current.deletedAt ? "deleting" : status, leaseToken: null, leaseExpiresAt: null, failureCount: 0, lastError: null, nextAttemptAt: new Date(Date.now() + (current.deletedAt ? 0 : Math.min(900_000, 30_000 * 2 ** Math.min(row.attempt, 5)))) } })
      return current.deletedAt ? "deleting" : status
    })
    return { status: committed }
  } catch {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM nova_agent_memory_link WHERE id = ${jobId} FOR UPDATE`
      const current = await tx.novaAgentMemoryLink.findUnique({ where: { id: jobId } })
      if (!current || current.leaseToken !== token) return
      await tx.novaAgentMemoryLink.updateMany({ where: { id: jobId, leaseToken: token }, data: { status: current.failureCount + 1 >= MAX_FAILURES ? "failed" : current.deletedAt ? "deleting" : "queued", failureCount: { increment: 1 }, nextAttemptAt: new Date(Date.now() + retryDelay(current.failureCount + 1)), leaseToken: null, leaseExpiresAt: null, lastError: backend.configured ? "Hosted history operation failed. Content is retained for retry when available; curated facts are unaffected." : "Hosted history search is not configured; curated facts are unaffected." } })
    })
    return { status: "retry_pending" }
  }
}

export async function listMemoryJobs(userId: string, agentId: string) {
  await ownedMemoryAgent(userId, agentId)
  return prisma.novaAgentMemoryLink.findMany({ where: { agentId, ownerUserId: userId }, orderBy: { updatedAt: "desc" }, take: 50, select: { id: true, status: true, attempt: true, lastError: true, nextAttemptAt: true, sessionId: true, memoryType: true, deletedAt: true, content: true, createdAt: true } })
}

export async function retryMemoryJob(userId: string, agentId: string, jobId: string) {
  await ownedMemoryAgent(userId, agentId)
  const row = await prisma.novaAgentMemoryLink.findFirst({ where: { id: jobId, agentId, ownerUserId: userId } })
  if (!row) throw agentError("Index job not found", 404)
  if (!row.content && !row.deletedAt) throw agentError("This legacy receipt has no retry payload. Use its source conversation.", 409)
  if (row.status !== "failed") throw agentError("This job is not awaiting a manual retry", 409)
  await prisma.novaAgentMemoryLink.updateMany({ where: { id: jobId, status: "failed", OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: new Date() } }] }, data: { status: row.deletedAt ? "deleting" : "queued", failureCount: 0, nextAttemptAt: new Date(), lastError: null } })
  await publishMemoryJob(jobId)
  return { status: "queued" }
}

export async function reconcileMemoryJobs(now = new Date()) {
  if (!memoryJobsEnabled()) return { disabled: true }
  const rows = await prisma.novaAgentMemoryLink.findMany({ where: { status: { in: ["queued", "indexing", "processing", "deleting"] }, nextAttemptAt: { lte: now }, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] }, select: { id: true }, orderBy: { nextAttemptAt: "asc" }, take: 100 })
  for (const row of rows) await publishMemoryJob(row.id)
  const deletions = await prisma.novaAgentMemoryNamespaceDeletion.findMany({ where: { status: "queued", nextAttemptAt: { lte: now }, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] }, select: { namespace: true }, orderBy: { nextAttemptAt: "asc" }, take: 100 })
  for (const row of deletions) await inngest.send({ name: "nova/agent-memory.erase", data: { namespace: row.namespace } })
  return { dispatched: rows.length, erasures: deletions.length }
}
