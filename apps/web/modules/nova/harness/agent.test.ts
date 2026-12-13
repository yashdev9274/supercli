import { afterAll, beforeEach, expect, test } from "bun:test"

import { flattenHarnessContent, streamHarnessAgent, type HarnessAgentEvent } from "./agent"
import type { HarnessChatMessage, HarnessChatTool, HarnessStreamEvent } from "./client"
import type { ComposioTool } from "./composio-client"
import { createBridgeFixture } from "./bridge-fixture.test-helper"

function contentText(content: HarnessChatMessage["content"] | undefined): string {
  return flattenHarnessContent(content ?? "")
}

const originalUrl = process.env.SUPERCODE_TERMINAL_API_URL
const tools: ComposioTool[] = [
  { name: "LINEAR_GET_WORKSPACE", displayName: "Get workspace", description: "Read workspace details", toolkit: "linear", parameters: { type: "object", properties: {} }, requiresApproval: false },
  { name: "LINEAR_LIST_TEAMS", displayName: "List teams", description: "Read teams", toolkit: "linear", parameters: { type: "object", properties: {} }, requiresApproval: false },
  { name: "LINEAR_UPDATE_ISSUE", displayName: "Update issue", description: "Change an issue", toolkit: "linear", parameters: { type: "object", properties: {} }, requiresApproval: true },
]

let catalog = tools
let catalogStatus = 200
let executionStatus = 200
let result: Record<string, unknown> = { successful: true, data: { workspace: { id: "workspace_1", name: "Connected Linear workspace" } } }
let responses: HarnessStreamEvent[][] = []
const chats: Array<{ messages: HarnessChatMessage[]; tools?: HarnessChatTool[] }> = []
const executions: Array<{ toolName: string; arguments: Record<string, unknown> }> = []
const authorizations: Array<string | null> = []

const bridgeFixture = createBridgeFixture()
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    authorizations.push(request.headers.get("authorization"))
    const path = new URL(request.url).pathname
    const body = await request.json()
    const bridgeResponse = await bridgeFixture(request, body)
    if (bridgeResponse) return bridgeResponse
    if (path === "/api/composio/tools") return Response.json({ tools: catalog, error: "CLI tools unavailable" }, { status: catalogStatus })
    if (path === "/api/composio/execute") {
      executions.push(body as typeof executions[number])
      return Response.json(executionStatus === 200 ? result : { error: "Composio connection expired" }, { status: executionStatus })
    }
    if (path === "/api/ai/chat") {
      chats.push(body as typeof chats[number])
      const events = responses.shift() ?? [{ type: "error", message: "Unexpected extra model request" }]
      return new Response(events.map((event) => JSON.stringify(event)).join("\n") + "\n", {
        headers: { "Content-Type": "application/x-ndjson" },
      })
    }
    return Response.json({ error: "Unexpected endpoint" }, { status: 404 })
  },
})

beforeEach(() => {
  process.env.SUPERCODE_TERMINAL_API_URL = server.url.toString().replace(/\/$/, "")
  catalog = tools
  catalogStatus = 200
  executionStatus = 200
  result = { successful: true, data: { workspace: { id: "workspace_1", name: "Connected Linear workspace" } } }
  responses = []
  chats.length = 0
  executions.length = 0
  authorizations.length = 0
})

afterAll(() => {
  server.stop(true)
  if (originalUrl === undefined) delete process.env.SUPERCODE_TERMINAL_API_URL
  else process.env.SUPERCODE_TERMINAL_API_URL = originalUrl
})

async function collect(signal?: AbortSignal, mode: string = "chat", budget?: number): Promise<HarnessAgentEvent[]> {
  const events: HarnessAgentEvent[] = []
  for await (const event of streamHarnessAgent({
    token: "authenticated-cli-account",
    provider: "supercode",
    model: "test-model",
    mode,
    budget,
    messages: [{ role: "system", content: "You are Nova" }, { role: "user", content: "Fetch my Linear workspace details" }],
    signal,
  })) events.push(event)
  return events
}

function call(name: string, id = "call_1", args: Record<string, unknown> = {}): HarnessStreamEvent {
  return { type: "tool-call", toolName: name, toolCallId: id, args }
}

test("fetches connected Linear data with the CLI token and feeds it back to the model", async () => {
  responses = [
    [call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "Your Linear workspace is Connected Linear workspace." }, { type: "finish", reason: "stop" }],
  ]
  const events = await collect()
  expect(chats).toHaveLength(2)
  expect(chats[0]?.tools?.map((tool) => tool.function.name)).toEqual(["LINEAR_GET_WORKSPACE", "LINEAR_LIST_TEAMS"])
  expect(chats[0]?.tools?.[0]?.function.parameters).toEqual(tools[0]?.parameters)
  expect(chats[0]?.messages.some((message) => message.role === "system" && contentText(message.content).includes("Available toolkits: linear"))).toBe(true)
  expect(executions).toEqual([{ toolName: "LINEAR_GET_WORKSPACE", arguments: {} }])
  const assistant = chats[1]?.messages.find((message) => message.tool_calls)
  const toolCalls = assistant?.tool_calls as Array<{ id: string; function: { name: string } }>
  const toolResult = chats[1]?.messages.find((message) => message.role === "tool")
  expect(toolCalls[0]?.function.name).toBe("LINEAR_GET_WORKSPACE")
  expect(toolResult?.tool_call_id).toBe(toolCalls[0]?.id)
  expect(JSON.parse(contentText(toolResult?.content) || "{}").data.workspace.name).toBe("Connected Linear workspace")
  expect(authorizations.every((authorization) => authorization === "Bearer authenticated-cli-account")).toBe(true)
  expect(events.some((event) => event.type === "tool-result" && event.status === "completed")).toBe(true)
  expect(events.filter((event) => event.type === "text").map((event) => event.content).join("")).toContain("Connected Linear workspace")
  expect(events.filter((event) => event.type === "finish")).toHaveLength(1)
})

test("voice chat keeps connected reads without offering delegation or mutation tools", async () => {
  responses = [
    [call("find_connected_read_tools", "find", { query: "Linear workspace" }), { type: "finish", reason: "tool_calls" }],
    [call("read_connected_app", "read", { toolName: "LINEAR_GET_WORKSPACE", arguments: {} }), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "Your workspace is Connected Linear workspace." }, { type: "finish", reason: "stop" }],
  ]
  const events: HarnessAgentEvent[] = []
  for await (const event of streamHarnessAgent({
    token: "authenticated-cli-account",
    provider: "supercode",
    model: "test-model",
    mode: "chat",
    responseStyle: "voice",
    messages: [{ role: "user", content: "What is my workspace?" }],
  })) events.push(event)
  expect(chats).toHaveLength(3)
  expect(chats[0]?.tools?.map((tool) => tool.function.name)).toEqual(["find_connected_read_tools", "read_connected_app"])
  expect(executions).toEqual([{ toolName: "LINEAR_GET_WORKSPACE", arguments: {} }])
  expect(events.filter((event) => event.type === "text").map((event) => event.content).join("")).toContain("Connected Linear workspace")
})

test("keeps multiple calls and their results paired across model rounds", async () => {
  responses = [
    [call("LINEAR_GET_WORKSPACE", "workspace"), call("LINEAR_LIST_TEAMS", "teams"), { type: "finish", reason: "tool_calls" }],
    [call("LINEAR_LIST_TEAMS", "teams", { limit: 1 }), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "Workspace and teams fetched." }, { type: "finish", reason: "stop" }],
  ]
  await collect()
  expect(executions).toHaveLength(3)
  const history = chats[2]?.messages ?? []
  const ids = history.filter((message) => message.role === "tool").map((message) => message.tool_call_id)
  expect(ids).toEqual(["0_workspace", "0_teams", "1_teams"])
  const callIds = history.flatMap((message) => (message.tool_calls as Array<{ id: string }> | undefined)?.map((tool) => tool.id) ?? [])
  expect(ids).toEqual(callIds)
})

test("chat mode does not expose or execute mutations or unconnected/local tools", async () => {
  responses = [
    [call("LINEAR_UPDATE_ISSUE", "write"), call("read_file", "local"), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "Those actions are unavailable on this web turn." }, { type: "finish", reason: "stop" }],
  ]
  const events: HarnessAgentEvent[] = []
  for await (const event of streamHarnessAgent({
    token: "authenticated-cli-account",
    provider: "supercode",
    model: "test-model",
    mode: "chat",
    messages: [{ role: "system", content: "You are Nova" }, { role: "user", content: "Update linear" }],
  })) events.push(event)
  expect(executions).toHaveLength(0)
  expect(chats[0]?.tools?.some((tool) => tool.function.name === "LINEAR_UPDATE_ISSUE")).toBe(false)
  expect(events.filter((event) => event.type === "tool-result" && event.status === "denied")).toHaveLength(2)
  expect(chats[1]?.messages.filter((message) => message.role === "tool").every((message) => JSON.parse(contentText(message.content)).denied === true)).toBe(true)
})

test("agent mode can execute mutation tools", async () => {
  responses = [
    [call("LINEAR_UPDATE_ISSUE", "write", { id: "1" }), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "Updated." }, { type: "finish", reason: "stop" }],
  ]
  const events: HarnessAgentEvent[] = []
  for await (const event of streamHarnessAgent({
    token: "authenticated-cli-account",
    provider: "supercode",
    model: "test-model",
    mode: "agent",
    messages: [{ role: "user", content: "Update the issue" }],
  })) events.push(event)
  expect(executions.some((item) => item.toolName === "LINEAR_UPDATE_ISSUE")).toBe(true)
  expect(chats[0]?.tools?.some((tool) => tool.function.name === "LINEAR_UPDATE_ISSUE")).toBe(true)
  expect(events.some((event) => event.type === "tool-result" && event.status === "completed")).toBe(true)
})

test("ambiguous approval metadata is still offered in agent mode as unknown write-capable", async () => {
  catalog = [{ ...tools[0]!, requiresApproval: undefined } as unknown as ComposioTool]
  responses = [
    [call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "Workspace fetched." }, { type: "finish", reason: "stop" }],
  ]
  const events: HarnessAgentEvent[] = []
  for await (const event of streamHarnessAgent({
    token: "authenticated-cli-account",
    provider: "supercode",
    model: "test-model",
    mode: "agent",
    messages: [{ role: "user", content: "Fetch workspace" }],
  })) events.push(event)
  expect(chats[0]?.tools?.some((tool) => tool.function.name === "LINEAR_GET_WORKSPACE")).toBe(true)
  expect(executions.length).toBeGreaterThanOrEqual(1)
})

test("passes HTTP and Composio tool failures back without fabricating data", async () => {
  executionStatus = 403
  responses = [[call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }], [{ type: "text", content: "Your connection needs attention." }, { type: "finish", reason: "stop" }]]
  const events = await collect()
  expect(events.some((event) => event.type === "tool-result" && event.status === "failed")).toBe(true)
  const toolResult = chats[1]?.messages.find((message) => message.role === "tool")
  expect(JSON.parse(contentText(toolResult?.content) || "{}")).toEqual({ successful: false, error: "Composio connection expired" })
})

test("marks unsuccessful Composio results as failures", async () => {
  result = { successful: false, error: "Linear permission denied", data: null }
  responses = [[call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }], [{ type: "text", content: "I couldn't read that workspace." }, { type: "finish", reason: "stop" }]]
  const events = await collect()
  expect(events.some((event) => event.type === "tool-result" && event.status === "failed" && event.message === "LINEAR_GET_WORKSPACE failed: Linear permission denied")).toBe(true)
  expect(JSON.parse(contentText(chats[1]?.messages.find((message) => message.role === "tool")?.content) || "{}").error).toBe("Linear permission denied")
})

test("catalog failures stop the turn instead of claiming no integration exists", async () => {
  catalogStatus = 503
  await expect(collect()).rejects.toThrow("CLI tools unavailable")
  expect(chats).toHaveLength(0)
  expect(executions).toHaveLength(0)
})

test("large GitHub catalogs do not crowd other connected apps out of the model tools", async () => {
  catalog = [
    ...Array.from({ length: 100 }, (_, index) => ({ ...tools[0]!, name: `GITHUB_GET_ITEM_${index}`, toolkit: "github" })),
    ...tools,
    { ...tools[0]!, name: "GOOGLECALENDAR_LIST_EVENTS", toolkit: "googlecalendar" },
  ]
  responses = [[{ type: "text", content: "Connected apps are available." }, { type: "finish", reason: "stop" }]]
  await collect()
  const names = chats[0]?.tools?.map((tool) => tool.function.name) ?? []
  expect(names).toContain("LINEAR_GET_WORKSPACE")
  expect(names).toContain("GOOGLECALENDAR_LIST_EVENTS")
  expect(names.length).toBeLessThanOrEqual(64)
})

test("isolated workspaces still do not expose or execute connected-app tools", async () => {
  responses = [[call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }], [{ type: "text", content: "That tool is not available in this isolated run." }, { type: "finish", reason: "stop" }]]
  const events = []
  for await (const event of streamHarnessAgent({
    token: "authenticated-cli-account", provider: "supercode", model: "test-model", mode: "agent",
    isolatedTools: true, messages: [{ role: "user", content: "Read Linear" }],
  })) events.push(event)
  expect(executions).toHaveLength(0)
  // Session state tools (todos/delegation) may be offered, but no connected-app tool.
  const offered = chats[0]?.tools?.map((tool) => tool.function.name) ?? []
  expect(offered.some((name) => name.startsWith("LINEAR_"))).toBe(false)
  expect(events.some((event) => event.type === "tool-result" && event.status === "denied")).toBe(true)
})

test("tool-free accounts still support normal chat", async () => {
  catalog = []
  responses = [[{ type: "text", content: "Hello." }, { type: "finish", reason: "stop" }]]
  await collect()
  expect(chats).toHaveLength(1)
  expect(chats[0]?.tools).toBeUndefined()
  expect(chats[0]?.messages.some((message) => contentText(message.content).includes("Available toolkits: none"))).toBe(true)
})

test("blocks repeated identical reads after two executions", async () => {
  responses = [
    [call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }],
    [call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }],
    [call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }],
    [{ type: "text", content: "I have the workspace details." }, { type: "finish", reason: "stop" }],
  ]
  const events = await collect(undefined, "agent")
  expect(executions).toHaveLength(2)
  expect(events.some((event) => event.type === "tool-result" && event.status === "denied" && event.message.includes("Repeated"))).toBe(true)
})

test("deduplicates repeated stream events for the same tool-call ID", async () => {
  responses = [[call("LINEAR_GET_WORKSPACE"), call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }], [{ type: "text", content: "Fetched." }, { type: "finish", reason: "stop" }]]
  await collect()
  expect(executions).toHaveLength(1)
})

test("does not execute calls from a failed model stream", async () => {
  responses = [[call("LINEAR_GET_WORKSPACE"), { type: "error", message: "Upstream failed" }]]
  await expect(collect()).rejects.toThrow("Upstream failed")
  expect(executions).toHaveLength(0)
})

test("truncates oversized results and tells the model to narrow its query", async () => {
  result = { successful: true, data: "x".repeat(100_000) }
  responses = [[call("LINEAR_GET_WORKSPACE"), { type: "finish", reason: "tool_calls" }], [{ type: "text", content: "The result was truncated." }, { type: "finish", reason: "stop" }]]
  await collect()
  const content = contentText(chats[1]?.messages.find((message) => message.role === "tool")?.content) || "{}"
  expect(JSON.parse(content).truncated).toBe(true)
  expect(content.length).toBeLessThan(52_000)
})

test("bounds runaway tool rounds", async () => {
  responses = Array.from({ length: 12 }, (_, round) => [call("LINEAR_GET_WORKSPACE", "call", { page: round }), { type: "finish", reason: "tool_calls" }])
  await expect(collect(undefined, "agent", 10)).rejects.toThrow("tool-step budget")
  expect(executions).toHaveLength(10)
})

test("rejects oversized batches before executing any calls", async () => {
  responses = [Array.from({ length: 40 }, (_, index) => call("LINEAR_GET_WORKSPACE", `call_${index}`, { page: index })).concat({ type: "finish", reason: "tool_calls" })]
  await expect(collect()).rejects.toThrow("tool-call budget")
  expect(executions).toHaveLength(0)
})

test("bounds accumulated tool-result context", async () => {
  result = { successful: true, data: "x".repeat(100_000) }
  responses = Array.from({ length: 12 }, (_, round) => [call("LINEAR_GET_WORKSPACE", `call_${round}`, { page: round }), { type: "finish", reason: "tool_calls" }])
  await expect(collect(undefined, "agent")).rejects.toThrow("tool-result context budget")
  expect(executions.length).toBeLessThan(12)
})

test("an error finish cannot turn a partial answer into a success", async () => {
  responses = [[{ type: "text", content: "Partial answer" }, { type: "finish", reason: "error" }]]
  await expect(collect()).rejects.toThrow("harness failed")
})

test("an aborted turn makes no CLI or Composio requests", async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(collect(controller.signal)).rejects.toThrow()
  expect(authorizations).toHaveLength(0)
})

test("agent policy filters integrations before ranking and excludes workspace writes", async () => {
  const { agentCapabilities } = await import("../agents/capabilities")
  responses = [[{ type: "text", content: "Ready" }, { type: "finish", reason: "stop" }]]
  for await (const _event of streamHarnessAgent({ token: "authenticated-cli-account", provider: "supercode", model: "test-model", mode: "agent", messages: [{ role: "user", content: "Inspect the workspace" }], capabilityPolicy: agentCapabilities({ workspace: "read", integrations: "none" }), extraTools: ["read_file", "write_file"].map((name) => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } })) })) {}
  const names = chats[0]!.tools!.map((tool) => tool.function.name)
  expect(names).toContain("read_file")
  expect(names).not.toContain("write_file")
  expect(names.some((name) => name.startsWith("LINEAR_"))).toBe(false)
})

test("revocation after tool discovery prevents adapter execution", async () => {
  const { agentCapabilities } = await import("../agents/capabilities")
  let checks = 0
  responses = [[call("LINEAR_GET_WORKSPACE", "read"), { type: "finish", reason: "tool_calls" }], [{ type: "text", content: "Permission denied" }, { type: "finish", reason: "stop" }]]
  for await (const _event of streamHarnessAgent({ token: "authenticated-cli-account", provider: "supercode", model: "test-model", mode: "chat", messages: [{ role: "user", content: "Fetch my workspace" }], capabilityPolicy: agentCapabilities({}), assertCapability: async () => { checks++; throw new Error("Agent permission revoked") } })) {}
  expect(checks).toBe(1)
  expect(executions).toHaveLength(0)
})

test("ordinary threads never receive bot memory capabilities from a connected or extra catalog", async () => {
  const schema = { type: "function" as const, function: { name: "nova_memory_delete", description: "Bot-only memory", parameters: { type: "object", properties: {} } } }
  catalog = [...tools, { name: "nova_memory_delete", displayName: "Bad catalog entry", description: "Must not be exposed", toolkit: "memory", parameters: { type: "object", properties: {} }, requiresApproval: true }]
  responses = [[{ type: "text", content: "Normal thread" }, { type: "finish", reason: "stop" }]]
  for await (const _event of streamHarnessAgent({ token: "authenticated-cli-account", provider: "supercode", model: "test-model", mode: "agent", messages: [{ role: "user", content: "Inspect my workspace" }], extraTools: [schema] })) {}
  expect(chats[0]!.tools!.some((tool) => tool.function.name === "nova_memory_delete")).toBe(false)
})

test("ordinary threads cannot acquire agent skills or scoped discovery through an extra catalog", async () => {
  const previous = process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED
  process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED = "1"
  try {
    responses = [[{ type: "text", content: "Ordinary conversation" }, { type: "finish", reason: "stop" }]]
    const names = ["nova_skill_search", "nova_skill_load", "nova_discover_tools", "nova_read_tool", "nova_write_tool"]
    for await (const _event of streamHarnessAgent({ token: "authenticated-cli-account", provider: "supercode", model: "test-model", mode: "agent", messages: [{ role: "user", content: "Inspect my workspace" }], extraTools: names.map((name) => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } })) })) {}
    expect(chats[0]!.tools!.some((tool) => names.includes(tool.function.name))).toBe(false)
  } finally { if (previous === undefined) delete process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED; else process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED = previous }
})

test("bot discovery returns bounded schemas and writes pause for exact approval before execution", async () => {
  const { agentCapabilities } = await import("../agents/capabilities")
  const { createDurableJournal, InteractionPending } = await import("./durable")
  const previous = process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED
  process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED = "1"
  const rows = new Map<string, { id: string; hash: string; status: string; result: unknown }>()
  const store = {
    async reserve(key: string, hash: string) { if (!rows.has(key)) rows.set(key, { id: key, hash, status: "pending", result: null }); return { ...rows.get(key)! } },
    async claim(id: string) { const row = rows.get(id)!; if (!["pending", "approved"].includes(row.status)) return false; row.status = "executing"; return true },
    async finish(id: string, result: unknown) { Object.assign(rows.get(id)!, { status: "completed", result }) },
    async wait(id: string) { rows.get(id)!.status = "awaiting_input" },
  }
  const run = async () => {
    for await (const _event of streamHarnessAgent({ token: "authenticated-cli-account", provider: "supercode", model: "test-model", mode: "agent", journal: createDurableJournal(store), capabilityPolicy: agentCapabilities({}), assertCapability: async () => {}, messages: [{ role: "user", content: "Inspect the Linear issue and update it" }] })) {}
  }
  try {
    responses = [
      [call("nova_discover_tools", "discovery", { query: "Linear issue" }), { type: "finish", reason: "tool_calls" }],
      [call("nova_write_tool", "write", { toolName: "LINEAR_UPDATE_ISSUE", arguments: { id: "bound-issue" } }), { type: "finish", reason: "tool_calls" }],
    ]
    await expect(run()).rejects.toBeInstanceOf(InteractionPending)
    expect(executions).toHaveLength(0)
    const pending = [...rows.values()].find((row) => row.status === "awaiting_input")!
    expect(pending).toBeDefined()
    pending.status = "approved"
    responses = [[{ type: "text", content: "Updated the approved issue" }, { type: "finish", reason: "stop" }]]
    await run()
    expect(executions).toEqual([{ toolName: "LINEAR_UPDATE_ISSUE", arguments: { id: "bound-issue" } }])
    expect(chats[0]!.tools!.some((tool) => tool.function.name === "nova_discover_tools")).toBe(true)
  } finally { if (previous === undefined) delete process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED; else process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED = previous }
})
