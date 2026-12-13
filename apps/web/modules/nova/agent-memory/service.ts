import prisma from "@super/db"
import { agentError } from "../agents/service"
import type { AgentMemoryHealth } from "./health"
import { namespaceFor, type AgentMemoryMatch } from "./backend"
import { hostedHistoryBackend } from "./hosted-backend"
import { enqueueAgentMemory, memoryJobsEnabled, publishMemoryJob, type MemoryJobInput } from "./jobs"
import { ownedMemoryAgent } from "./ownership"

export type AgentMemoryType = MemoryJobInput["memoryType"]
export type { AgentMemoryMatch } from "./backend"
export { namespaceFor } from "./backend"

export async function searchAgentMemory(input: { userId: string; agentId: string; query: string; limit?: number }): Promise<AgentMemoryMatch[]> {
  await ownedMemoryAgent(input.userId, input.agentId)
  if (!input.query.trim()) return []
  const matches = await hostedHistoryBackend.search(namespaceFor(input.userId, input.agentId), input.query.trim().slice(0, 2000), Math.max(1, Math.min(input.limit ?? 5, 10)))
  const links = await prisma.novaAgentMemoryLink.findMany({ where: { ownerUserId: input.userId, agentId: input.agentId, deletedAt: null, status: "indexed", OR: [
    { id: { in: matches.flatMap((match) => typeof match.metadata.memoryLinkId === "string" ? [match.metadata.memoryLinkId] : []) } },
    { supermemoryDocumentId: { in: matches.flatMap((match) => match.documentId ? [match.documentId] : []) } },
  ] }, select: { id: true, sessionId: true, taskId: true, source: true, supermemoryDocumentId: true, memoryType: true } })
  // Only live local receipts authorize recall. Remote results cannot resurrect tombstones.
  const seen = new Set<string>()
  return matches.flatMap((match) => {
    const link = links.find((row) => row.id === match.metadata.memoryLinkId || (match.documentId && row.supermemoryDocumentId === match.documentId))
    if (link && seen.has(link.id)) return []
    if (link) seen.add(link.id)
    return link ? [{ ...match, id: link.id, content: match.content.slice(0, 8000), metadata: { memoryLinkId: link.id, memoryType: link.memoryType, sessionId: link.sessionId, taskId: link.taskId, source: link.source, storage: "hosted-history" } }] : []
  })
}

export async function forgetAgentMemory(input: { userId: string; agentId: string; documentId: string }) {
  await ownedMemoryAgent(input.userId, input.agentId)
  const link = await prisma.novaAgentMemoryLink.findFirst({ where: { ownerUserId: input.userId, agentId: input.agentId, OR: [{ id: input.documentId }, { supermemoryDocumentId: input.documentId }] } })
  if (!link) throw agentError("Memory not found", 404)
  if (link.deletedAt) return { status: link.status }
  // Stop recall immediately, then fence the in-flight writer before remote deletion.
  await prisma.novaAgentMemoryLink.updateMany({ where: { id: link.id, deletedAt: null }, data: { deletedAt: new Date(), content: null, status: "deleting", failureCount: 0, nextAttemptAt: link.leaseExpiresAt && link.leaseExpiresAt > new Date() ? new Date(link.leaseExpiresAt.getTime() + 30_000) : new Date(), lastError: null } })
  await publishMemoryJob(link.id)
  return { status: "deleting" }
}

export const rememberAgentMemory = enqueueAgentMemory

/** Local receipts and configuration; this never promises provider availability. */
export async function agentMemoryHealth(userId: string, agentId: string): Promise<AgentMemoryHealth> {
  await ownedMemoryAgent(userId, agentId)
  const counts = await prisma.novaAgentMemoryLink.groupBy({ by: ["status"], where: { ownerUserId: userId, agentId }, _count: { _all: true } })
  const count = (status: string) => counts.find((row) => row.status === status)?._count._all ?? 0
  return { configured: hostedHistoryBackend.configured, storage: "hosted", queued: count("queued") + count("indexing") + count("processing"), indexed: count("indexed"), failed: count("failed"), deleting: count("deleting"), workerEnabled: memoryJobsEnabled() }
}
