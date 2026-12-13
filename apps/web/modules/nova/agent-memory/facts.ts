import prisma, { type Prisma } from "@super/db"
import { z } from "zod"
import { agentError } from "../agents/service"

export const factInput = z.object({ content: z.string().trim().min(1).max(2000), essential: z.boolean().default(false) }).strict()
export const factUpdate = factInput.extend({ essential: factInput.shape.essential.removeDefault(), revision: z.number().int().positive() }).partial({ content: true, essential: true }).strict()
const ownerWhere = (userId: string, agentId: string) => ({ id: agentId, ownerUserId: userId, status: "active" })
async function owned(tx: Prisma.TransactionClient, userId: string, agentId: string) {
  // Serialize edits and the essential budget across simultaneous clients.
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM nova_agent WHERE id = ${agentId} AND "ownerUserId" = ${userId} AND status = 'active' FOR UPDATE`
  if (!rows.length) throw agentError("Agent not found", 404)
}
export async function listAgentFacts(userId: string, agentId: string) {
  if (!await prisma.novaAgent.findFirst({ where: ownerWhere(userId, agentId), select: { id: true } })) throw agentError("Agent not found", 404)
  return prisma.novaAgentFact.findMany({ where: { agentId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 200 })
}
export async function saveAgentFact(userId: string, agentId: string, raw: unknown, provenance?: { sessionId: string }) {
  const input = factInput.parse(raw)
  return prisma.$transaction((tx) => saveAgentFactInTransaction(tx, userId, agentId, input, provenance))
}
export async function saveAgentFactInTransaction(tx: Prisma.TransactionClient, userId: string, agentId: string, input: z.infer<typeof factInput>, provenance?: { sessionId: string }) {
  await owned(tx, userId, agentId)
  if (provenance && !await tx.agentSession.findFirst({ where: { id: provenance.sessionId, agentId, initiatorMembership: { userId } }, select: { id: true } })) throw agentError("Source conversation not found", 404)
  const duplicate = await tx.novaAgentFact.findFirst({ where: { agentId, content: input.content } })
  if (duplicate) return duplicate
  const facts = await tx.novaAgentFact.findMany({ where: { agentId }, select: { essential: true } })
  if (facts.length >= 200) throw agentError("Memory inventory is full (200 facts). Remove a fact first.", 409)
  if (input.essential && facts.filter((fact) => fact.essential).length >= 8) throw agentError("Essential memory is limited to eight facts", 409)
  return tx.novaAgentFact.create({ data: { agentId, ...input, source: provenance ? "agent" : "user", sourceSessionId: provenance?.sessionId } })
}
export async function updateAgentFact(userId: string, agentId: string, id: string, raw: unknown) {
  const { revision, ...input } = factUpdate.parse(raw)
  return prisma.$transaction(async (tx) => {
    await owned(tx, userId, agentId)
    const fact = await tx.novaAgentFact.findFirst({ where: { id, agentId, revision } })
    if (!fact) throw agentError("Memory changed or was deleted. Refresh before editing.", 409)
    if (input.essential && !fact.essential && await tx.novaAgentFact.count({ where: { agentId, essential: true } }) >= 8) throw agentError("Essential memory is limited to eight facts", 409)
    return tx.novaAgentFact.update({ where: { id }, data: { ...input, revision: { increment: 1 } } })
  })
}
export async function deleteAgentFact(userId: string, agentId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await owned(tx, userId, agentId)
    return tx.novaAgentFact.deleteMany({ where: { id, agentId } })
  })
}
