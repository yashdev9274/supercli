import prisma from "@super/db"

/**
 * Bot-lane agent resolution: which connected coding agent should serve an
 * inbound Slack/GitHub/Linear run. Codex (ChatGPT vault) wins; then providers
 * whose Lane B transport is powered by a stored per-user key; finally
 * deployment-level env agents. Returns null → caller falls back to the
 * single-shot LLM path (generateNovaResponse).
 *
 * Provider ids match AGENT_TURN_PROVIDERS keys in ./agent-turn.ts.
 */

export type BotAgentSelection = {
  provider: string
  model?: string
}

export type BotAgentDeps = {
  codexConnected: (userId: string) => Promise<boolean>
  providerKeyConnected: (userId: string, provider: string) => Promise<boolean>
  envAgentProvider: () => string | null
}

async function defaultCodexConnected(userId: string): Promise<boolean> {
  const connection = await prisma.novaCodexConnection.findFirst({
    where: { state: "connected", membership: { userId, status: "active" } },
    select: { membershipId: true },
  })
  return Boolean(connection)
}

async function defaultProviderKeyConnected(userId: string, provider: string): Promise<boolean> {
  try {
    const { readProviderConfigForUser } = await import("../provider-credentials/server")
    const state = await readProviderConfigForUser(userId, provider)
    return Boolean(state.config?.apiKey)
  } catch {
    return false
  }
}

function defaultEnvAgentProvider(): string | null {
  if (process.env.DEVIN_API_KEY?.trim() && process.env.DEVIN_ORG_ID?.trim()) return "devin-agent"
  return null
}

const defaultDeps: BotAgentDeps = {
  codexConnected: defaultCodexConnected,
  providerKeyConnected: defaultProviderKeyConnected,
  envAgentProvider: defaultEnvAgentProvider,
}

/** Ordered (agent provider, credential provider) pairs — first connected wins. */
const AGENT_PREFERENCE: Array<{ agent: string; credential?: string }> = [
  { agent: "codex-agent" },
  { agent: "claude-code-agent", credential: "claude-code" },
  { agent: "opencode-agent", credential: "opencode" },
  { agent: "cursor-agent", credential: "cursor" },
  { agent: "gemini-agent", credential: "google" },
]

export async function resolveBotAgentProvider(
  userId: string,
  deps: BotAgentDeps = defaultDeps,
): Promise<BotAgentSelection | null> {
  for (const entry of AGENT_PREFERENCE) {
    const connected = entry.agent === "codex-agent"
      ? await deps.codexConnected(userId)
      : entry.credential
        ? await deps.providerKeyConnected(userId, entry.credential)
        : false
    if (connected) return { provider: entry.agent }
  }
  const envAgent = deps.envAgentProvider()
  return envAgent ? { provider: envAgent } : null
}
