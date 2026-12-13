import prisma from "@super/db"
import type { AgentHistoryBackend } from "./backend"
import { hostedHistoryBackend } from "./hosted-backend"
import { memoryJobsEnabled } from "./jobs"

export async function eraseAgentMemoryNamespace(namespace: string, backend: AgentHistoryBackend = hostedHistoryBackend) {
  if (!memoryJobsEnabled()) return { status: "disabled" }
  const token = crypto.randomUUID(), now = new Date()
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT namespace FROM nova_agent_memory_namespace_deletion WHERE namespace = ${namespace} FOR UPDATE`
    const current = await tx.novaAgentMemoryNamespaceDeletion.findUnique({ where: { namespace } })
    if (!current || current.status === "deleted" || current.nextAttemptAt > now || (current.leaseExpiresAt && current.leaseExpiresAt > now)) return null
    await tx.novaAgentMemoryNamespaceDeletion.update({ where: { namespace }, data: { leaseToken: token, leaseExpiresAt: new Date(now.getTime() + 120_000), attempt: { increment: 1 } } })
    return current
  })
  if (!row) return { status: "waiting" }
  try {
    if (!backend.configured) throw new Error("Hosted history is not configured")
    await backend.clear(namespace)
    await prisma.novaAgentMemoryNamespaceDeletion.updateMany({ where: { namespace, leaseToken: token }, data: { status: "deleted", leaseToken: null, leaseExpiresAt: null, lastError: null } })
    return { status: "deleted" }
  } catch {
    // Erasure keeps retrying at bounded intervals even after account deletion.
    await prisma.novaAgentMemoryNamespaceDeletion.updateMany({ where: { namespace, leaseToken: token }, data: { leaseToken: null, leaseExpiresAt: null, nextAttemptAt: new Date(Date.now() + Math.min(3_600_000, 30_000 * 2 ** Math.min(row.attempt + 1, 7))), lastError: "Hosted namespace erasure is pending; local recall remains blocked" } })
    return { status: "retry_pending" }
  }
}
