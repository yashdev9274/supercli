import { describe, expect, test } from "bun:test"

import { resolveBotAgentProvider, type BotAgentDeps } from "./bot-agent"

function deps(overrides: Partial<BotAgentDeps> = {}): BotAgentDeps {
  return {
    codexConnected: async () => false,
    providerKeyConnected: async () => false,
    envAgentProvider: () => null,
    ...overrides,
  }
}

describe("resolveBotAgentProvider", () => {
  test("returns null when nothing is connected", async () => {
    expect(await resolveBotAgentProvider("user-1", deps())).toBeNull()
  })

  test("prefers codex over other connected agents", async () => {
    const selection = await resolveBotAgentProvider("user-1", deps({
      codexConnected: async () => true,
      providerKeyConnected: async () => true,
    }))
    expect(selection).toEqual({ provider: "codex-agent" })
  })

  test("falls back through provider-key agents in order", async () => {
    const seen: string[] = []
    const selection = await resolveBotAgentProvider("user-1", deps({
      providerKeyConnected: async (_user, provider) => {
        seen.push(provider)
        return provider === "opencode"
      },
    }))
    expect(selection).toEqual({ provider: "opencode-agent" })
    expect(seen).toEqual(["claude-code", "opencode"])
  })

  test("uses env agent only after per-user connections miss", async () => {
    const selection = await resolveBotAgentProvider("user-1", deps({
      envAgentProvider: () => "devin-agent",
    }))
    expect(selection).toEqual({ provider: "devin-agent" })
  })

  test("per-user agent beats env agent", async () => {
    const selection = await resolveBotAgentProvider("user-1", deps({
      codexConnected: async () => true,
      envAgentProvider: () => "devin-agent",
    }))
    expect(selection).toEqual({ provider: "codex-agent" })
  })
})
