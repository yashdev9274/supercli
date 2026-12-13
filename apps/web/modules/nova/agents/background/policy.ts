import { executionHost } from "../host-contract"

export function backgroundAgentsEnabled(): boolean {
  return process.env.NOVA_AGENT_BACKGROUND_ENABLED === "1"
}

export function backgroundHostIssue(agent: { executionHost: unknown }, request: { localWorktree?: unknown; computerUse?: boolean; computerDeviceId?: string }): string | null {
  if (executionHost(agent.executionHost).kind === "desktop" || request.localWorktree || request.computerUse || request.computerDeviceId) {
    return "This task requires an interactive authorized desktop host. Open its conversation on that computer to continue."
  }
  return null
}
