import { z } from "zod"

const access = z.enum(["none", "read", "write"])
export const agentCapabilitiesSchema = z.object({
  workspace: access.default("write"),
  workspaceIds: z.array(z.string().trim().min(1).max(256)).max(100).nullable().default(null),
  integrations: access.default("write"),
  toolkits: z.array(z.string().trim().min(1).max(80)).max(100).nullable().default(null),
  web: z.boolean().default(true),
  browser: z.boolean().default(true),
  computer: access.default("write"),
  memory: access.default("write"),
  history: z.boolean().default(true),
}).strict()
export const agentCapabilitiesPatchSchema = z.object({
  workspace: agentCapabilitiesSchema.shape.workspace.removeDefault().optional(),
  workspaceIds: agentCapabilitiesSchema.shape.workspaceIds.removeDefault().optional(),
  integrations: agentCapabilitiesSchema.shape.integrations.removeDefault().optional(),
  toolkits: agentCapabilitiesSchema.shape.toolkits.removeDefault().optional(),
  web: z.boolean().optional(),
  browser: z.boolean().optional(),
  computer: agentCapabilitiesSchema.shape.computer.removeDefault().optional(),
  memory: agentCapabilitiesSchema.shape.memory.removeDefault().optional(),
  history: z.boolean().optional(),
}).strict()
export type AgentCapabilities = z.infer<typeof agentCapabilitiesSchema>
export const DEFAULT_AGENT_CAPABILITIES = agentCapabilitiesSchema.parse({})
export function agentCapabilities(value: unknown): AgentCapabilities {
  // Invalid policy fails closed. Legacy records retain existing authorized access.
  return agentCapabilitiesSchema.parse(value ?? {})
}
export function restrictedCapabilities(value: unknown): boolean {
  return JSON.stringify(agentCapabilities(value)) !== JSON.stringify(DEFAULT_AGENT_CAPABILITIES)
}
export type CapabilityTool = { name: string; access: "read" | "write" | "execute" | "state"; domain: "workspace" | "integrations" | "web" | "browser" | "computer" | "memory" | "history" | "coordination"; toolkit?: string }
export function capabilityAllows(policy: AgentCapabilities, tool: CapabilityTool): boolean {
  if (tool.domain === "coordination") return true
  if (tool.domain === "web" || tool.domain === "browser" || tool.domain === "history") return policy[tool.domain]
  const level = policy[tool.domain]
  if (level === "none" || (level === "read" && tool.access !== "read")) return false
  if (tool.domain === "integrations" && policy.toolkits !== null) return Boolean(tool.toolkit && policy.toolkits.some((name) => name.toLowerCase() === tool.toolkit!.toLowerCase()))
  return true
}
export function assertWorkspaceCapability(policy: AgentCapabilities, ids: string[]) {
  if (!ids.length) return
  if (policy.workspace === "none" || (policy.workspaceIds !== null && !ids.some((id) => policy.workspaceIds!.includes(id)))) throw new Error("This workspace is outside the agent’s permitted workspaces")
}
