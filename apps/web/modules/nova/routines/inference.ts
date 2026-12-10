import { createCodexRuntime } from "../codex/runtime"
import { codexContextForUser } from "../codex/server"
import { isManagedProvider, managedTransportPair } from "../harness/managed"
import { createProviderTransport } from "../provider-credentials/runtime"
import { isProviderCredentialProvider, readProviderConfigForUser } from "../provider-credentials/server"
import { DEFAULT_NOVA_MODEL } from "../../nova-web/models"

export async function routineInference(userId: string, agent: { provider: string | null; model: string | null; effort: string }, signal: AbortSignal, sessionId: string) {
  const provider = agent.provider?.trim() || "supercode"
  const model = agent.model?.trim() || (provider === "supercode" ? DEFAULT_NOVA_MODEL : "")
  if (!model) throw new Error("Select a model for this agent before running routines")
  if (isManagedProvider(provider)) return { provider, model, ...managedTransportPair(userId) }
  if (provider === "codex") {
    const runtime = createCodexRuntime(await codexContextForUser(userId, sessionId))
    return { provider, model, chatTransport: await runtime.prepare(model, agent.effort, signal), childTransport: (childSignal?: AbortSignal) => runtime.prepare(model, agent.effort, childSignal ?? signal) }
  }
  if (!isProviderCredentialProvider(provider)) throw new Error("This agent provider does not support scheduled routines")
  const state = await readProviderConfigForUser(userId, provider)
  if (!state.config) throw new Error("Reconnect this agent provider before running routines")
  const config = state.config
  if (config.models?.length && !config.models.some((entry) => entry.id === model)) throw new Error("The configured routine model is unavailable")
  return { provider, model, chatTransport: createProviderTransport(state.provider, config), childTransport: async () => createProviderTransport(state.provider, config) }
}
