import { z } from "zod"
import { agentCapabilitiesSchema, agentCapabilitiesPatchSchema } from "./capabilities"
import { creationRequestId } from "./creation-request-contract"
import { executionHostSchema } from "./host-contract"

export const agentInputSchema = z.object({
  name: z.string().trim().min(1, "Agent name is required").max(120),
  description: z.string().trim().max(500).optional().default(""),
  instructions: z.string().trim().min(1, "Agent instructions are required").max(20_000),
  provider: z.string().trim().max(80).optional().default(""),
  model: z.string().trim().max(160).optional().default(""),
  avatarType: z.string().trim().max(32).optional().default("clover"),
  avatarColor: z.string().trim().max(32).optional().default("#3b93ed"),
  capabilities: agentCapabilitiesSchema.default(() => agentCapabilitiesSchema.parse({})),
  executionHost: executionHostSchema.default({ kind: "cloud" }),
  effort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).optional().default("high"),
})

export const agentCreateSchema = agentInputSchema.extend({ clientRequestId: creationRequestId.optional() })

export const agentUpdateSchema = agentInputSchema.extend({
  description: agentInputSchema.shape.description.removeDefault(),
  provider: agentInputSchema.shape.provider.removeDefault(),
  model: agentInputSchema.shape.model.removeDefault(),
  avatarType: agentInputSchema.shape.avatarType.removeDefault(),
  avatarColor: agentInputSchema.shape.avatarColor.removeDefault(),
  capabilities: agentCapabilitiesPatchSchema.optional(),
  executionHost: agentInputSchema.shape.executionHost.removeDefault(),
  effort: agentInputSchema.shape.effort.removeDefault(),
}).partial().extend({
  status: z.enum(["active", "archived"]).optional(),
})

export type AgentInput = z.infer<typeof agentInputSchema>
export type AgentUpdate = z.infer<typeof agentUpdateSchema>

export type AgentDto = AgentInput & {
  id: string
  ownerUserId: string
  status: string
  createdAt: string
  updatedAt: string
  archivedAt: string | null
}
