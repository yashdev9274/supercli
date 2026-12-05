import { describe, expect, test } from "bun:test"

import { createManagedChatTransport, isManagedProvider } from "./managed"
import type { HarnessChatMessage } from "./client"

const messages: HarnessChatMessage[] = [{ role: "user", content: "hi" }]

describe("isManagedProvider", () => {
  test("covers the CLI-managed set only", () => {
    for (const p of ["supercode", "concentrateai", "mergedev", "orcarouter"]) {
      expect(isManagedProvider(p)).toBe(true)
    }
    for (const p of ["neon", "google", "minimax", "openrouter", "nvidia", "codex", "cursor", "opencode", "", undefined, null]) {
      expect(isManagedProvider(p)).toBe(false)
    }
  })
})

describe("createManagedChatTransport", () => {
  test("unknown provider yields an error event", async () => {
    // isManagedProvider gates this in the route; call the transport directly.
    const transport = createManagedChatTransport("user_1")
    const events = []
    for await (const event of transport({ token: "t", messages, provider: "neon", model: "m" })) events.push(event)
    expect(events).toEqual([{ type: "error", message: "No in-process transport for provider neon" }])
  })

  test("missing server key yields a config error before any fetch", async () => {
    const key = process.env.CONCENTRATEAI_API_KEY
    delete process.env.CONCENTRATEAI_API_KEY
    try {
      const transport = createManagedChatTransport("user_1")
      const events = []
      for await (const event of transport({ token: "t", messages, provider: "supercode", model: "deepseek-v4-flash" })) events.push(event)
      expect(events[0]).toEqual({
        type: "error",
        message: "supercode is not configured on this server (CONCENTRATEAI_API_KEY missing)",
      })
    } finally {
      if (key !== undefined) process.env.CONCENTRATEAI_API_KEY = key
    }
  })

  test("model outside the server-key allowlist is rejected", async () => {
    const key = process.env.CONCENTRATEAI_API_KEY
    process.env.CONCENTRATEAI_API_KEY = "test-key"
    try {
      const transport = createManagedChatTransport("user_1")
      const events = []
      for await (const event of transport({ token: "t", messages, provider: "supercode", model: "anthropic/claude-opus-5" })) events.push(event)
      expect(events).toEqual([{ type: "error", message: "Bring your own API key to use anthropic/claude-opus-5" }])
    } finally {
      if (key === undefined) delete process.env.CONCENTRATEAI_API_KEY
      else process.env.CONCENTRATEAI_API_KEY = key
    }
  })
})
