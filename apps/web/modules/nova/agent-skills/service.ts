import prisma, { type Prisma } from "@super/db"
import { getAgent, agentError } from "../agents/service"
import { agentCapabilities, capabilityAllows, type CapabilityTool } from "../agents/capabilities"
import { stableHash } from "../harness/durable"
import { agentSkillsEnabled, skillMutation, skillRequirements } from "./contracts"

async function lockAgent(tx: Prisma.TransactionClient, userId: string, agentId: string) {
  await tx.$queryRaw`SELECT id FROM nova_agent WHERE id = ${agentId} AND "ownerUserId" = ${userId} FOR UPDATE`
  const agent = await tx.novaAgent.findFirst({ where: { id: agentId, ownerUserId: userId, status: "active", organization: { memberships: { some: { userId, status: "active" } } } }, select: { id: true, capabilities: true } })
  if (!agent) throw agentError("Agent not found", 404)
  return agent
}
const include = { versions: { orderBy: { version: "desc" as const } } }
export async function listAgentSkills(userId: string, agentId: string) {
  await getAgent(userId, agentId)
  return prisma.novaAgentSkill.findMany({ where: { agentId }, include, orderBy: { name: "asc" }, take: 10 })
}

export async function mutateAgentSkill(userId: string, agentId: string, raw: unknown) {
  const input = skillMutation.parse(raw)
  return prisma.$transaction(async (tx) => {
    await lockAgent(tx, userId, agentId)
    if (input.action === "install") {
      if (await tx.novaAgentSkill.count({ where: { agentId } }) >= 10) throw agentError("An agent can retain up to ten skills", 409)
      if (await tx.novaAgentSkill.findUnique({ where: { agentId_name: { agentId, name: input.name } } })) throw agentError("This skill already exists; stage a version or activate a previous version", 409)
      const skill = await tx.novaAgentSkill.create({ data: { agentId, name: input.name } })
      const version = { content: input.content, source: input.source, requirements: input.requirements }
      await tx.novaAgentSkillVersion.create({ data: { skillId: skill.id, version: 1, ...version, hash: stableHash(version) } })
      return tx.novaAgentSkill.findUniqueOrThrow({ where: { id: skill.id }, include })
    }
    const skill = await tx.novaAgentSkill.findFirst({ where: { id: input.skillId, agentId, revision: input.revision }, include })
    if (!skill) throw agentError("Skill changed. Refresh before editing or reviewing it.", 409)
    if (input.action === "disable") return tx.novaAgentSkill.update({ where: { id: skill.id }, data: { enabled: false, revision: { increment: 1 } }, include })
    if (input.action === "stage") {
      if (skill.versions.length >= 10) throw agentError("A skill can retain ten immutable versions", 409)
      const version = { content: input.content, source: input.source, requirements: input.requirements }
      const hash = stableHash(version)
      if (skill.versions.some((item) => item.hash === hash)) throw agentError("That exact skill version already exists; activate it instead", 409)
      await tx.novaAgentSkillVersion.create({ data: { skillId: skill.id, version: (skill.versions[0]?.version ?? 0) + 1, ...version, hash } })
      return tx.novaAgentSkill.update({ where: { id: skill.id }, data: { revision: { increment: 1 } }, include })
    }
    const selected = skill.versions.find((version) => version.id === input.versionId && version.hash === input.hash)
    if (!selected) throw agentError("The reviewed skill version does not match", 409)
    // Activating/rolling back a version reviews its full requirements but never
    // edits the agent's capability profile. Unsupported requirements stay blocked.
    return tx.novaAgentSkill.update({ where: { id: skill.id }, data: { enabled: true, activeVersion: selected.version, revision: { increment: 1 } }, include })
  })
}

export async function pinAgentSkills(userId: string, agentId: string, runId: string) {
  if (!agentSkillsEnabled()) return
  await prisma.$transaction(async (tx) => {
    await lockAgent(tx, userId, agentId)
    await tx.$queryRaw`SELECT id FROM agent_run WHERE id = ${runId} FOR UPDATE`
    const run = await tx.agentRun.findFirst({ where: { id: runId, cancellationAt: null, agentSession: { agentId, initiatorMembership: { userId, status: "active" } }, status: { in: ["gathering_context", "planning", "executing"] } }, select: { skillsPinnedAt: true } })
    if (!run) throw agentError("Skill task is unavailable", 409)
    if (run.skillsPinnedAt) return
    const skills = await tx.novaAgentSkill.findMany({ where: { agentId, enabled: true }, include, take: 10 })
    for (const skill of skills) {
      const version = skill.versions.find((item) => item.version === skill.activeVersion)
      if (version) await tx.novaAgentSkillPin.create({ data: { runId, skillId: skill.id, versionId: version.id } })
    }
    // Pin the empty set too: installing a skill cannot silently change an active run.
    await tx.agentRun.update({ where: { id: runId }, data: { skillsPinnedAt: new Date() } })
  })
}

export async function findPinnedSkills(userId: string, agentId: string, runId: string, query: string, runtime?: { mode: string; tools: CapabilityTool[] }) {
  if (!agentSkillsEnabled()) throw agentError("Agent skills are not enabled", 409)
  const agent = await getAgent(userId, agentId)
  const run = await prisma.agentRun.findFirst({ where: { id: runId, cancellationAt: null, status: "executing", agentSession: { agentId, initiatorMembership: { userId, status: "active" } } }, select: { id: true } })
  if (!run) throw agentError("Skill task is unavailable", 409)
  const policy = agentCapabilities(agent.capabilities)
  const pins = await prisma.novaAgentSkillPin.findMany({ where: { runId, version: { skill: { agentId, enabled: true } } }, include: { version: { include: { skill: { select: { name: true } } } } }, take: 10 })
  const words = query.trim().toLowerCase().slice(0, 200).split(/\W+/).filter(Boolean)
  return pins.filter((pin) => skillRequirements.parse(pin.version.requirements).every((item) => capabilityAllows(policy, { ...item, name: `skill:${pin.version.skill.name}` })
    && (!runtime || ((runtime.mode === "agent" || item.access === "read") && runtime.tools.some((tool) => tool.domain === item.domain && (!item.toolkit || tool.toolkit?.toLowerCase() === item.toolkit.toLowerCase()) && (item.access === "read" || tool.access === item.access || (item.access === "write" && tool.access === "execute")))))))
    .map((pin) => ({ name: pin.version.skill.name, versionId: pin.version.id, version: pin.version.version, hash: pin.version.hash, content: pin.version.content, source: pin.version.source, requirements: pin.version.requirements }))
    .map((skill) => ({ ...skill, score: Number(skill.name === query.trim().toLowerCase()) * 1000 + words.reduce((total, word) => total + Number(`${skill.name} ${skill.content}`.toLowerCase().includes(word)), 0) }))
    .filter((skill) => !words.length || skill.score > 0).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 6)
}
