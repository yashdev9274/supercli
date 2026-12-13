import { agentRuntimeIssue } from "../nova/agents/runtime-contract"
import type { ProviderState } from "./components/provider-connections"

export type AgentReadiness = { label: string; detail: string; available: boolean | null; repair?: "agent" | "models" }
export function agentReadiness(
  agent: { status: string; provider: string; model: string; capabilities?: unknown; executionHost?: unknown },
  connections: { loading: boolean; states: Partial<Record<string, ProviderState>> },
  codex: { loading: boolean; connected: boolean; error: string | null; models: { id: string }[] },
): AgentReadiness {
  if (agent.status !== "active") return { label: "Inactive", detail: "Activate this agent before starting work.", available: false }
  const provider = agent.provider || "supercode"
  try {
    const issue = agentRuntimeIssue(agent, provider)
    if (issue) return { label: "Update agent settings", detail: issue, available: false, repair: "agent" }
  } catch { return { label: "Update agent settings", detail: "This agent has invalid permissions or host settings. Edit the agent before starting work.", available: false, repair: "agent" } }
  if (provider === "supercode") return { label: "Enabled", detail: "Cloud availability and usage are checked when a task starts.", available: null }
  if (provider === "codex") {
    if (codex.loading) return { label: "Checking connection", detail: "Checking Codex model access.", available: null }
    if (codex.error) return { label: "Check connection", detail: "Could not verify Codex. Check Models settings.", available: false }
    if (!codex.connected) return { label: "Connect model", detail: "Connect Codex in Models settings.", available: false }
    if (!codex.models.some((model) => model.id === agent.model)) return { label: "Select model", detail: "Choose an available Codex model in agent settings.", available: false }
    return { label: "Connection available", detail: "Codex is connected. Task execution is checked when work starts.", available: true }
  }
  if (connections.loading) return { label: "Checking connection", detail: "Checking the selected provider.", available: null }
  const state = connections.states[provider]
  if (!state) return { label: "Check provider", detail: "This provider's availability has not been verified. Check Models settings.", available: null }
  if (!state.connected) return { label: "Connect model", detail: "Reconnect this provider in Models settings.", available: false }
  if (!state.enabled) return { label: "Model disabled", detail: "Enable this provider in Models settings.", available: false }
  if (!agent.model || !state.models?.some((model) => model.id === agent.model)) return { label: "Select model", detail: "Choose an available model in agent settings.", available: false }
  return { label: "Connection available", detail: "The provider is connected. Task execution is checked when work starts.", available: true }
}
