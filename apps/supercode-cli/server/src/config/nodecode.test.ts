import { readFileSync } from "node:fs"
import { afterEach, describe, expect, test } from "bun:test"
import { tool } from "ai"
import { z } from "zod"
import {
  DEFAULT_NODECODE_BASE_URL,
  DEFAULT_NODECODE_MODEL,
  NODECODE_DOCS_URL,
  getNodecodeApiKey,
  nodecodeConfig,
  normalizeNodecodeBaseURL,
} from "./nodecode.config.ts"
import { NodecodeService } from "../cli/ai/nodecode-service.ts"
import { getByokSessionKey, saveProviderApiKey } from "../runtime/config/cli-config.ts"
import { getContextWindow } from "../../../../../packages/inference-meter/context-windows.ts"
import { getProviderDisplayNameFromRaw, PROVIDER_COLORS } from "../../../../../packages/inference-meter/pricing.ts"

const ENV_KEYS = [
  "NODECODE_API_KEY",
  "NODECODE_BYOK_PROD_KEY",
  "NODECODE_BYOK_DEV_KEY",
  "NODECODE_BASE_URL",
  "NODECODE_MODEL",
  "NODECODE_MAX_TOKENS",
] as const

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}
for (const key of ENV_KEYS) savedEnv[key] = process.env[key]

function clearNodecodeEnv() {
  for (const key of ENV_KEYS) delete process.env[key]
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
})

// All credentials below are synthetic fixtures; no live requests are made.
describe("Nodecode provider", () => {
  test("validates and normalizes HTTPS base URLs", () => {
    expect(normalizeNodecodeBaseURL(" https://api.nodecode.ai/v1/ ")).toBe(DEFAULT_NODECODE_BASE_URL)
    expect(normalizeNodecodeBaseURL("https://api.nodecode.ai/v1///")).toBe(DEFAULT_NODECODE_BASE_URL)
    for (const bad of [
      "",
      "not-a-url",
      "http://api.nodecode.ai/v1",
      "https://user:pass@api.nodecode.ai/v1",
      "https://api.nodecode.ai/v1?key=secret",
      "https://api.nodecode.ai/v1#frag",
    ]) {
      expect(() => normalizeNodecodeBaseURL(bad)).toThrow("HTTPS URL")
    }
  })

  test("resolves API key precedence and trims whitespace", () => {
    expect(getNodecodeApiKey({})).toBe("")
    expect(getNodecodeApiKey({ NODECODE_API_KEY: " sk-nc-plain " })).toBe("sk-nc-plain")
    expect(
      getNodecodeApiKey({
        NODECODE_API_KEY: "sk-nc-plain",
        NODECODE_BYOK_DEV_KEY: "sk-nc-dev",
      }),
    ).toBe("sk-nc-dev")
    expect(
      getNodecodeApiKey({
        NODECODE_API_KEY: "sk-nc-plain",
        NODECODE_BYOK_DEV_KEY: "sk-nc-dev",
        NODECODE_BYOK_PROD_KEY: "sk-nc-prod",
      }),
    ).toBe("sk-nc-prod")
  })

  test("requires explicit BYOK key and supports session-only saveProviderApiKey", async () => {
    clearNodecodeEnv()
    expect(() => new NodecodeService()).toThrow("Set NODECODE_API_KEY")

    await saveProviderApiKey("nodecode", "sk-nc-session-fixture")
    expect(getByokSessionKey("nodecode")).toBe("sk-nc-session-fixture")
    expect(nodecodeConfig.baseUrl).toBe(DEFAULT_NODECODE_BASE_URL)
    expect(nodecodeConfig.model).toBe(DEFAULT_NODECODE_MODEL)

    const svc = new NodecodeService()
    expect(svc.modelName).toBe("nodecode-cyber-v1")

    const custom = new NodecodeService("nodecode-decide-v1")
    expect(custom.modelName).toBe("nodecode-decide-v1")
  })

  test("wires provider factory, slash commands, context window, and display metadata", () => {
    const providerSrc = readFileSync(new URL("../cli/ai/provider.ts", import.meta.url), "utf8")
    const modelSrc = readFileSync(
      new URL("../cli/commands/slashCommands/model.ts", import.meta.url),
      "utf8",
    )
    const connectSrc = readFileSync(
      new URL("../cli/commands/slashCommands/connect.ts", import.meta.url),
      "utf8",
    )
    expect(providerSrc).toContain('| "nodecode"')
    expect(providerSrc).toContain('case "nodecode":')
    expect(providerSrc).not.toContain('new ServerProxyService("nodecode"')
    expect(modelSrc).toContain('value: "nodecode-cyber-v1"')
    expect(modelSrc).toContain('provider: "nodecode"')
    expect(modelSrc).toContain('p === "nodecode" ? "Nodecode"')
    expect(connectSrc).toContain('value: "nodecode"')
    expect(connectSrc).toContain(NODECODE_DOCS_URL)

    expect(getContextWindow("nodecode-cyber-v1")).toBe(1_048_576)
    expect(getProviderDisplayNameFromRaw("nodecode")).toBe("Nodecode")
    expect(PROVIDER_COLORS.nodecode).toBeDefined()
  })

  test("streams text and reasoning tokens via OpenAI-compatible SSE", async () => {
    let seenUrl = ""
    let seenAuth = ""
    let seenBody: any = null

    const sseBody = [
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{"role":"assistant","reasoning_content":"checking"},"finish_reason":null}]}',
      "",
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{"content":"HELLO-NODECODE"},"finish_reason":null}]}',
      "",
      'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}',
      "",
      "data: [DONE]",
      "",
    ].join("\n")

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
      const headers = new Headers(init?.headers)
      seenAuth = headers.get("authorization") ?? ""
      seenBody = init?.body ? JSON.parse(String(init.body)) : null
      return new Response(sseBody, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }) as unknown as typeof fetch

    const svc = new NodecodeService("nodecode-cyber-v1", {
      apiKey: "sk-nc-synthetic-stream",
      fetch: mockFetch,
      logErrors: false,
    })

    const chunks: string[] = []
    const reasoning: string[] = []
    const result = await svc.sendMessage(
      [{ role: "user", content: "say hi" }],
      (c) => chunks.push(c),
      undefined,
      undefined,
      undefined,
      (r) => reasoning.push(r),
    )

    expect(seenUrl).toBe("https://api.nodecode.ai/v1/chat/completions")
    expect(seenAuth).toBe("Bearer sk-nc-synthetic-stream")
    expect(seenBody.model).toBe("nodecode-cyber-v1")
    expect(seenBody.stream).toBe(true)
    expect(chunks.join("")).toBe("HELLO-NODECODE")
    expect(reasoning.join("")).toBe("checking")
    expect(result.content).toBe("HELLO-NODECODE")
  })

  test("executes tool call round-trip through executeToolLoop", async () => {
    let turn = 0
    const mockFetch = (async (_input: string | URL | Request, _init?: RequestInit) => {
      turn++
      if (turn === 1) {
        const sseTurn1 = [
          'data: {"id":"chatcmpl-t1","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_note","arguments":"{\\"name\\":\\"alpha\\"}"}}]},"finish_reason":null}]}',
          "",
          'data: {"id":"chatcmpl-t1","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":20,"completion_tokens":10,"total_tokens":30}}',
          "",
          "data: [DONE]",
          "",
        ].join("\n")
        return new Response(sseTurn1, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        })
      }
      const sseTurn2 = [
        'data: {"id":"chatcmpl-t2","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{"role":"assistant","content":"TOOL-OK:alpha-42"},"finish_reason":null}]}',
        "",
        'data: {"id":"chatcmpl-t2","object":"chat.completion.chunk","created":1700000000,"model":"nodecode-cyber-v1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":35,"completion_tokens":8,"total_tokens":43}}',
        "",
        "data: [DONE]",
        "",
      ].join("\n")
      return new Response(sseTurn2, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      })
    }) as unknown as typeof fetch

    const svc = new NodecodeService("nodecode-cyber-v1", {
      apiKey: "sk-nc-synthetic-tools",
      fetch: mockFetch,
      logErrors: false,
    })

    const toolCalls: string[] = []
    const result = await svc.sendMessage(
      [{ role: "user", content: "read alpha" }],
      undefined,
      {
        read_note: tool({
          description: "Read a named note",
          inputSchema: z.object({ name: z.string() }),
          execute: async ({ name }) => JSON.stringify({ success: true, data: { content: `${name}-42` } }),
        }),
      },
      (tc: { toolName: string }) => toolCalls.push(tc.toolName),
    )

    expect(turn).toBe(2)
    expect(toolCalls).toEqual(["read_note"])
    expect(result.content).toBe("TOOL-OK:alpha-42")
  })

  test("executes generateObject and surfaces 401 auth errors cleanly", async () => {
    const okFetch = (async () =>
      new Response(
        JSON.stringify({
          id: "chatcmpl-2",
          object: "chat.completion",
          created: 1700000000,
          model: "nodecode-cyber-v1",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: '{"status":"ok","provider":"nodecode"}' },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch

    const svc = new NodecodeService("nodecode-cyber-v1", {
      apiKey: "sk-nc-synthetic-obj",
      fetch: okFetch,
      logErrors: false,
    })
    const out = await svc.generateObject(
      z.object({ status: z.string(), provider: z.string() }),
      "return ok",
    )
    expect(out.object).toEqual({ status: "ok", provider: "nodecode" })

    const errFetch = (async () =>
      new Response(
        JSON.stringify({ error: { message: "Invalid or missing API key.", type: "invalid_api_key" } }),
        { status: 401, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch

    const badSvc = new NodecodeService("nodecode-cyber-v1", {
      apiKey: "sk-nc-secret-should-not-leak",
      fetch: errFetch,
      logErrors: false,
    })
    let caught = ""
    try {
      await badSvc.sendMessage([{ role: "user", content: "ping" }])
    } catch (err) {
      caught = err instanceof Error ? err.message : String(err)
    }
    expect(caught).toContain("Invalid or missing API key")
    expect(caught).not.toContain("sk-nc-secret-should-not-leak")
  })
})
