import prisma from "@super/db"
import { agentCapabilities, assertWorkspaceCapability, capabilityAllows, type CapabilityTool } from "./capabilities"

export function agentCapabilityGuard(userId: string, agentId: string, workspaceIds: string[] = []) {
  const load = async () => {
    const agent = await prisma.novaAgent.findFirst({ where: { id: agentId, ownerUserId: userId, status: "active" }, select: { capabilities: true } })
    if (!agent) throw new Error("Agent not found or disabled")
    const policy = agentCapabilities(agent.capabilities)
    assertWorkspaceCapability(policy, workspaceIds)
    return policy
  }
  return {
    load,
    assert: async (tool: CapabilityTool) => {
      if (!capabilityAllows(await load(), tool)) throw new Error(`Agent permission revoked or unavailable: ${tool.name}`)
    },
  }
}
