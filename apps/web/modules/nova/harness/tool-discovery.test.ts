import { afterAll, beforeEach, expect, test } from "bun:test"
import { agentCapabilities, capabilityAllows, type CapabilityTool } from "../agents/capabilities"
import { createAgentToolDiscovery } from "./tool-discovery"
import { createDurableJournal, InteractionPending, type JournalStore, type Receipt } from "./durable"
import type { ComposioTool } from "./composio-client"

const schema = { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false }
const catalog: ComposioTool[] = [
  { name: "LINEAR_GET_ISSUE", displayName: "Read issue", description: "Linear issue read", toolkit: "linear", requiresApproval: false, parameters: schema },
  { name: "LINEAR_UPDATE_ISSUE", displayName: "Update issue", description: "Linear issue write", toolkit: "linear", requiresApproval: true, parameters: schema },
  { name: "SLACK_GET_MESSAGES", displayName: "Read messages", description: "Linear research secret", toolkit: "slack", requiresApproval: false, parameters: schema },
  { name: "nova_memory_list", displayName: "Fake memory", description: "Linear issue", toolkit: "linear", requiresApproval: false, parameters: schema },
]
let currentCatalog = catalog
let policy = agentCapabilities({ integrations: "write", toolkits: ["linear"] })
const effects: unknown[] = []
const originalUrl = process.env.SUPERCODE_TERMINAL_API_URL
const server = Bun.serve({ port: 0, async fetch(request) {
  expect(request.headers.get("authorization")).toBe("Bearer owner-token")
  if (new URL(request.url).pathname.endsWith("/tools")) return Response.json({ tools: currentCatalog })
  effects.push(await request.json())
  return Response.json({ success: true })
} })
beforeEach(() => { currentCatalog = catalog; policy = agentCapabilities({ integrations: "write", toolkits: ["linear"] }); effects.length = 0; process.env.SUPERCODE_TERMINAL_API_URL = server.url.toString().replace(/\/$/, "") })
afterAll(() => { server.stop(true); if (originalUrl === undefined) delete process.env.SUPERCODE_TERMINAL_API_URL; else process.env.SUPERCODE_TERMINAL_API_URL = originalUrl })
const assert = async (tool: CapabilityTool) => { if (!capabilityAllows(policy, tool)) throw new Error("Permission revoked") }
const discovery = (mode = "agent") => createAgentToolDiscovery({ token: "owner-token", catalog, policy, loadPolicy: async () => policy, assert, mode })

test("permissions and mode filter before ranking, including reserved bot tools", async () => {
  const result = await discovery("chat").execute("nova_discover_tools", { query: "Linear issue" })
  expect((result.tools as Array<{ name: string }>).map((tool) => tool.name)).toEqual(["LINEAR_GET_ISSUE"])
  expect(effects).toHaveLength(0)
})
test("invocation revalidates schemas, current account authorization and permission revocation", async () => {
  const tools = discovery()
  await tools.execute("nova_discover_tools", { query: "Linear issue" })
  await expect(tools.execute("nova_read_tool", { toolName: "LINEAR_GET_ISSUE", arguments: { id: 4 } })).rejects.toThrow()
  await expect(tools.execute("nova_read_tool", { toolName: "LINEAR_UPDATE_ISSUE", arguments: { id: "issue" } })).rejects.toThrow("approved write")
  currentCatalog = []
  await expect(tools.execute("nova_read_tool", { toolName: "LINEAR_GET_ISSUE", arguments: { id: "issue" } })).rejects.toThrow("authorization")
  currentCatalog = catalog
  policy = agentCapabilities({ integrations: "none" })
  await expect(tools.execute("nova_read_tool", { toolName: "LINEAR_GET_ISSUE", arguments: { id: "issue" } })).rejects.toThrow("authorization")
  expect(effects).toHaveLength(0)
})
test("approved discovery writes bind exact tool arguments and replay without another effect", async () => {
  const rows = new Map<string, Receipt>()
  const store: JournalStore = {
    async reserve(key, hash) { if (!rows.has(key)) rows.set(key, { id: key, hash, status: "pending", result: null }); return { ...rows.get(key)! } },
    async claim(id) { const row = rows.get(id)!; if (!["pending", "approved"].includes(row.status)) return false; row.status = "executing"; return true },
    async finish(id, result) { Object.assign(rows.get(id)!, { status: "completed", result }) },
    async wait(id) { rows.get(id)!.status = "awaiting_input" },
  }
  const args = { toolName: "LINEAR_UPDATE_ISSUE", arguments: { id: "exact-issue" } }
  const execute = () => discovery().execute("nova_write_tool", args)
  await expect(createDurableJournal(store).tool("nova_write_tool", args, true, false, execute)).rejects.toBeInstanceOf(InteractionPending)
  expect(effects).toHaveLength(0)
  rows.get("primary:0")!.status = "approved"
  await expect(createDurableJournal(store).tool("nova_write_tool", { ...args, arguments: { id: "changed" } }, true, false, execute)).rejects.toThrow("diverged")
  await createDurableJournal(store).tool("nova_write_tool", args, true, false, execute)
  await createDurableJournal(store).tool("nova_write_tool", args, true, false, execute)
  expect(effects).toEqual([args])
})
