import { agentCapabilities, restrictedCapabilities } from "./capabilities"
import { executionHost } from "./host-contract"

/** Shared client/server compatibility checks, independent of ordinary thread mode. */
export function agentRuntimeIssue(agent: { capabilities?: unknown; executionHost?: unknown }, provider: string): string | null {
  const policy = agentCapabilities(agent.capabilities)
  const host = executionHost(agent.executionHost)
  const native = provider.endsWith("-agent")
  if (host.kind === "desktop" && (native || provider === "local")) return "This bot requires its selected computer. Choose a hosted chat model to use that computer."
  if (host.kind === "desktop" && policy.computer === "none") return "Computer access is disabled for this desktop-bound bot. Enable computer access or choose cloud execution."
  if (restrictedCapabilities(policy) && (native || provider === "local")) return "This runtime cannot enforce bot-agent permissions. Choose a hosted chat model."
  return null
}
