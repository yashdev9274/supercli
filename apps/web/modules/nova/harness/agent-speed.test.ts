import { afterAll, expect, test } from "bun:test"

import { streamHarnessAgent, type ChatTransport } from "./agent"
import type { HarnessChatTool } from "./client"
import { createBridgeFixture } from "./bridge-fixture.test-helper"
import { webSearchHarnessTools } from "./web-search"

const previousUrl = process.env.SUPERCODE_TERMINAL_API_URL
const bridge = createBridgeFixture()
let catalogRequests = 0
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = await request.json()
    const response = await bridge(request, body)
    if (response) return response
    catalogRequests++
    return Response.json({ error: "Connected-app discovery should not run for a public lookup" }, { status: 503 })
  },
})
afterAll(() => {
  server.stop(true)
  if (previousUrl === undefined) delete process.env.SUPERCODE_TERMINAL_API_URL
  else process.env.SUPERCODE_TERMINAL_API_URL = previousUrl
})

test("a public lookup skips the app catalog and coordination tools, then answers from real search results", async () => {
  process.env.SUPERCODE_TERMINAL_API_URL = server.url.toString().replace(/\/$/, "")
  let rounds = 0
  let searches = 0
  let offered: HarnessChatTool[] = []
  const transport: ChatTransport = async function* (input) {
    offered = input.tools ?? []
    if (rounds++ === 0) {
      yield { type: "tool-call", toolName: "exa_search", toolCallId: "search", args: { query: "ConcentrateAI LLM provider" } }
      yield { type: "finish", reason: "tool_calls" }
    } else {
      expect(input.messages.some((message) => message.role === "tool" && String(message.content).includes("https://example.com/source"))).toBe(true)
      yield { type: "text", content: "The search returned this source: https://example.com/source" }
      yield { type: "finish", reason: "stop" }
    }
  }
  const events = []
  for await (const event of streamHarnessAgent({
    token: "fixture", provider: "codex", model: "fixture", mode: "chat",
    messages: [{ role: "user", content: "web search about concentrateai llm provider" }],
    extraTools: [...webSearchHarnessTools(), { type: "function", function: { name: "GITHUB_GET_REPO", description: "Read a connected repository", parameters: { type: "object", properties: {} } } }], chatTransport: transport,
    executeExtraTool: async () => { searches++; return { successful: true, results: [{ title: "Source", url: "https://example.com/source", snippet: "Retrieved evidence" }] } },
  })) events.push(event)
  expect(catalogRequests).toBe(0)
  expect(searches).toBe(1)
  expect(rounds).toBe(2)
  expect(offered.map((tool) => tool.function.name)).not.toContain("delegate")
  expect(offered.map((tool) => tool.function.name)).not.toContain("todowrite")
  expect(offered.map((tool) => tool.function.name)).not.toContain("GITHUB_GET_REPO")
  expect(offered).toHaveLength(3)
  expect(events.some((event) => event.type === "text" && event.content.includes("https://example.com/source"))).toBe(true)
})
