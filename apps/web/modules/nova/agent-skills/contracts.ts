import { z } from "zod"

export const skillRequirements = z.array(z.object({
  domain: z.enum(["workspace", "integrations", "web", "browser", "computer", "memory", "history"]),
  access: z.enum(["read", "write", "execute"]), toolkit: z.string().trim().min(1).max(80).optional(),
}).strict()).max(20)
const text = { content: z.string().trim().min(1).max(20_000), source: z.string().trim().min(1).max(500), requirements: skillRequirements.default([]) }
const target = { skillId: z.string().min(1).max(128), revision: z.number().int().positive() }
export const skillMutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("install"), name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/), ...text, reviewed: z.literal(true) }).strict(),
  z.object({ action: z.literal("stage"), ...target, ...text }).strict(),
  z.object({ action: z.literal("activate"), ...target, versionId: z.string().min(1).max(128), hash: z.string().regex(/^[a-f0-9]{64}$/), reviewed: z.literal(true) }).strict(),
  z.object({ action: z.literal("disable"), ...target }).strict(),
])
export const agentSkillsEnabled = (): boolean => process.env.NOVA_AGENT_SKILLS_ENABLED === "1"
