import prisma from "@super/db"
import { agentError } from "../agents/service"

export async function ownedMemoryAgent(userId: string, agentId: string) {
  const agent = await prisma.novaAgent.findFirst({ where: { id: agentId, ownerUserId: userId, status: "active", organization: { memberships: { some: { userId, status: "active" } } } }, select: { id: true, organizationId: true, capabilities: true } })
  if (!agent) throw agentError("Agent not found", 404)
  return agent
}
