import prisma from "@super/db"
import { z } from "zod"
import { agentError } from "../agents/service"
import { factInput, saveAgentFactInTransaction } from "./facts"
import { ownedMemoryAgent } from "./ownership"

export async function suggestAgentMemory(userId: string, agentId: string, sessionId: string, raw: unknown) {
  const { content } = factInput.parse(raw)
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM nova_agent WHERE id = ${agentId} AND "ownerUserId" = ${userId} AND status = 'active' FOR UPDATE`
    if (!rows.length || !await tx.agentSession.findFirst({ where: { id: sessionId, agentId, initiatorMembership: { userId, status: "active" } }, select: { id: true } })) throw agentError("Source conversation not found", 404)
    const existing = await tx.novaAgentMemorySuggestion.findFirst({ where: { agentId, sourceSessionId: sessionId, content, status: "pending" } })
    if (existing) return existing
    if (await tx.novaAgentMemorySuggestion.count({ where: { agentId, status: "pending" } }) >= 50) throw agentError("Review pending suggestions before adding more (limit 50)", 409)
    return tx.novaAgentMemorySuggestion.create({ data: { agentId, content, sourceSessionId: sessionId } })
  })
}

export async function listMemorySuggestions(userId: string, agentId: string) {
  await ownedMemoryAgent(userId, agentId)
  return prisma.novaAgentMemorySuggestion.findMany({ where: { agentId, status: "pending" }, orderBy: { createdAt: "asc" }, take: 50 })
}

export async function reviewMemorySuggestion(userId: string, agentId: string, raw: unknown) {
  const input = z.object({ id: z.string().min(1).max(128), decision: z.enum(["accept", "dismiss"]) }).strict().parse(raw)
  await ownedMemoryAgent(userId, agentId)
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM nova_agent WHERE id = ${agentId} AND "ownerUserId" = ${userId} FOR UPDATE`
    const suggestion = await tx.novaAgentMemorySuggestion.findFirst({ where: { id: input.id, agentId } })
    if (!suggestion) throw agentError("Suggestion not found", 404)
    const status = input.decision === "accept" ? "accepted" : "dismissed"
    if (suggestion.status === status) return { status }
    if (suggestion.status !== "pending") throw agentError("Suggestion was already reviewed", 409)
    // Budget, provenance and acceptance commit together. Replaying an accepted
    // suggestion cannot resurrect a fact the user subsequently deleted.
    if (input.decision === "accept") await saveAgentFactInTransaction(tx, userId, agentId, { content: suggestion.content, essential: false }, { sessionId: suggestion.sourceSessionId })
    await tx.novaAgentMemorySuggestion.update({ where: { id: input.id }, data: { status, reviewedAt: new Date() } })
    return { status }
  })
}
