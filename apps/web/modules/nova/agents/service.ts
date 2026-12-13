import prisma from "@super/db"

import { ensureUserOrganization } from "@/modules/integrations/lib/org"

import { agentCapabilities } from "./capabilities"
import { executionHost } from "./host-contract"
import { creationRequest, deletedCreation } from "./creation-request"
import { agentCreateSchema, agentUpdateSchema, type AgentDto } from "./contracts"

export function agentError(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode })
}

async function agentMembership(userId: string) {
  const organizationId = await ensureUserOrganization(userId)
  const membership = await prisma.organizationMembership.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
  })
  if (!membership || membership.status !== "active") {
    throw agentError("Active organization membership required", 403)
  }
  return { organizationId, membership }
}

function serializeAgent(agent: {
  id: string
  ownerUserId: string
  name: string
  description: string | null
  instructions: string
  provider: string | null
  model: string | null
  avatarType: string
  avatarColor: string
  effort: string
  capabilities?: unknown
  executionHost?: unknown
  status: string
  createdAt: Date
  updatedAt: Date
  archivedAt: Date | null
}): AgentDto {
  return {
    id: agent.id,
    ownerUserId: agent.ownerUserId,
    name: agent.name,
    description: agent.description ?? "",
    instructions: agent.instructions,
    provider: agent.provider ?? "",
    model: agent.model ?? "",
    avatarType: agent.avatarType,
    avatarColor: agent.avatarColor,
    capabilities: agentCapabilities(agent.capabilities),
    executionHost: executionHost(agent.executionHost),
    effort: agent.effort as AgentDto["effort"],
    status: agent.status,
    createdAt: agent.createdAt.toISOString(),
    updatedAt: agent.updatedAt.toISOString(),
    archivedAt: agent.archivedAt?.toISOString() ?? null,
  }
}

const agentSelect = {
  id: true,
  ownerUserId: true,
  name: true,
  description: true,
  instructions: true,
  provider: true,
  model: true,
  avatarType: true,
  avatarColor: true,
  effort: true,
  capabilities: true,
  executionHost: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  archivedAt: true,
} as const

export async function listAgents(userId: string): Promise<AgentDto[]> {
  const { organizationId } = await agentMembership(userId)
  const agents = await prisma.novaAgent.findMany({
    where: { organizationId, ownerUserId: userId, status: { not: "archived" } },
    select: agentSelect,
    orderBy: { updatedAt: "desc" },
    take: 100,
  })
  return agents.map(serializeAgent)
}

export async function getAgent(userId: string, id: string): Promise<AgentDto> {
  const { organizationId } = await agentMembership(userId)
  const agent = await prisma.novaAgent.findFirst({ where: { id, organizationId, ownerUserId: userId }, select: agentSelect })
  if (!agent) throw agentError("Agent not found", 404)
  return serializeAgent(agent)
}

export async function updateAgent(userId: string, id: string, raw: unknown): Promise<AgentDto> {
  const input = agentUpdateSchema.parse(raw)
  const { organizationId } = await agentMembership(userId)
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM nova_agent WHERE id = ${id} AND "ownerUserId" = ${userId} AND "organizationId" = ${organizationId} FOR UPDATE`
    const existing = await tx.novaAgent.findFirst({ where: { id, organizationId, ownerUserId: userId }, select: { id: true, capabilities: true } })
    if (!existing) throw agentError("Agent not found", 404)
    await validateHost(userId, organizationId, input.executionHost)
    const agent = await tx.novaAgent.update({
      where: { id },
      data: {
        ...(input.capabilities === undefined ? {} : { capabilities: agentCapabilities({ ...agentCapabilities(existing.capabilities), ...input.capabilities }) }),
        ...(input.executionHost === undefined ? {} : { executionHost: input.executionHost }),
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.description === undefined ? {} : { description: input.description || null }),
        ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
        ...(input.provider === undefined ? {} : { provider: input.provider || null }),
        ...(input.model === undefined ? {} : { model: input.model || null }),
        ...(input.avatarType === undefined ? {} : { avatarType: input.avatarType || "clover" }),
        ...(input.avatarColor === undefined ? {} : { avatarColor: input.avatarColor || "#3b93ed" }),
        ...(input.effort === undefined ? {} : { effort: input.effort || "high" }),
        ...(input.status === undefined ? {} : { status: input.status, archivedAt: input.status === "archived" ? new Date() : null }),
      },
      select: agentSelect,
    })
    return serializeAgent(agent)
  })
}

export async function deleteAgent(userId: string, id: string): Promise<void> {
  const { organizationId } = await agentMembership(userId)
  const existing = await prisma.novaAgent.findFirst({ where: { id, organizationId, ownerUserId: userId }, select: { id: true } })
  if (!existing) throw agentError("Agent not found", 404)
  await prisma.novaAgent.delete({ where: { id } })
}

export async function createAgent(userId: string, raw: unknown): Promise<AgentDto> {
  const { clientRequestId, ...input } = agentCreateSchema.parse(raw)
  const { organizationId } = await agentMembership(userId)
  return prisma.$transaction(async (tx) => {
    const request = await creationRequest(tx, { userId, operation: "agent", requestId: clientRequestId, payload: input })
    if (request.resourceId) {
      const existing = await tx.novaAgent.findFirst({ where: { id: request.resourceId, organizationId, ownerUserId: userId }, select: agentSelect })
      if (!existing) throw deletedCreation()
      return serializeAgent(existing)
    }
    await validateHost(userId, organizationId, input.executionHost)
    const agent = await tx.novaAgent.create({
      data: {
        organizationId,
        ownerUserId: userId,
        ...input,
        description: input.description || null,
        provider: input.provider || null,
        model: input.model || null,
        avatarType: input.avatarType || "clover",
        avatarColor: input.avatarColor || "#3b93ed",
        effort: input.effort || "high",
      },
      select: agentSelect,
    })
    await request.complete(agent.id)
    return serializeAgent(agent)
  })
}

async function validateHost(userId: string, organizationId: string, host: AgentDto["executionHost"] | undefined) {
  if (!host || host.kind === "cloud") return
  const device = await prisma.desktopDevice.findFirst({ where: { id: host.deviceId, userId, organizationId, revokedAt: null, status: { startsWith: "cua-" } }, select: { id: true } })
  if (!device) throw agentError("Select an enrolled computer owned by your account", 400)
}
