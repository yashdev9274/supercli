import { z } from "zod"
import { classifyComposioTool, validateArguments } from "@super/agent-runtime"
import { capabilityAllows, type AgentCapabilities, type CapabilityTool } from "../agents/capabilities"
import { isBotAgentTool, toolCapability } from "../agents/tool-capability"
import { requestHarnessComposio, type ComposioTool } from "./composio-client"
import type { HarnessChatTool } from "./client"

export function rankTools(tools: ComposioTool[], query: string, limit = 6): ComposioTool[] {
  const words = query.toLowerCase().slice(0, 2000).split(/\W+/).filter((word) => word.length > 1)
  return tools.map((tool) => ({ tool, score: words.reduce((score, word) => score + Number(`${tool.name} ${tool.displayName} ${tool.toolkit} ${tool.description}`.toLowerCase().includes(word)), 0) }))
    .filter((item) => !words.length || item.score > 0).sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name)).slice(0, Math.max(1, Math.min(limit, 12))).map((item) => item.tool)
}

export function createAgentToolDiscovery(input: {
  catalog: ComposioTool[]; token: string; mode: string; policy: AgentCapabilities;
  loadPolicy?: () => Promise<AgentCapabilities>; assert: (tool: CapabilityTool) => Promise<void>; signal?: AbortSignal
}) {
  const invokeProperties = { toolName: { type: "string", minLength: 1, maxLength: 200 }, arguments: { type: "object", additionalProperties: true } }
  const tools: HarnessChatTool[] = [
    { type: "function", function: { name: "nova_discover_tools", description: "Find up to six authorized connected-app tools for this task. Permissions, app authorization and mode are applied before ranking. Returns schemas; discovering a tool never executes it.", parameters: { type: "object", properties: { query: { type: "string", minLength: 1, maxLength: 200 } }, required: ["query"], additionalProperties: false } } },
    { type: "function", function: { name: "nova_read_tool", description: "Invoke an authorized read-only connected-app tool using its discovered schema. Current app access and agent permissions are checked again.", parameters: { type: "object", properties: invokeProperties, required: ["toolName", "arguments"], additionalProperties: false } } },
    ...(input.mode === "agent" && input.policy.integrations === "write" ? [{ type: "function" as const, function: { name: "nova_write_tool", description: "Propose a connected-app action using its discovered name and exact arguments. Requires approval for this exact task/action; current account access and agent permissions are checked again before execution.", parameters: { type: "object", properties: invokeProperties, required: ["toolName", "arguments"], additionalProperties: false } } }] : []),
  ]
  function filter(catalog: ComposioTool[], policy: AgentCapabilities) {
    return catalog.filter((tool) => !isBotAgentTool(tool.name) && capabilityAllows(policy, toolCapability(tool.name, tool)) && (input.mode === "agent" || classifyComposioTool(tool.name, tool.requiresApproval) === "read"))
  }
  return { tools, async execute(name: string, raw: Record<string, unknown>): Promise<Record<string, unknown>> {
    input.signal?.throwIfAborted()
    const policy = await input.loadPolicy?.() ?? input.policy
    if (name === "nova_discover_tools") {
      const args = z.object({ query: z.string().trim().min(1).max(200) }).strict().parse(raw)
      const matches = rankTools(filter(input.catalog, policy), args.query)
      for (const tool of matches) await input.assert(toolCapability(tool.name, tool))
      return { tools: matches.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters, requiresApproval: classifyComposioTool(tool.name, tool.requiresApproval) !== "read" })) }
    }
    if (!["nova_read_tool", "nova_write_tool"].includes(name)) throw new Error("Unknown discovery capability")
    const args = z.object({ toolName: z.string().min(1).max(200), arguments: z.record(z.string(), z.unknown()) }).strict().parse(raw)
    if (JSON.stringify(args.arguments).length > 64_000) throw new Error("Tool arguments exceed limits")
    // Re-fetch account authorization and schema. No mutable discovery state is
    // needed, so journal replay after approval/restart keeps the same contract.
    const current = await requestHarnessComposio<{ tools: ComposioTool[] }>("tools", input.token, {}, input.signal)
    const tool = filter(current.tools, policy).find((item) => item.name === args.toolName)
    if (!tool) throw new Error("Connected tool authorization was revoked or is unavailable")
    const read = classifyComposioTool(tool.name, tool.requiresApproval) === "read"
    if (name === "nova_read_tool" && !read) throw new Error("Use the approved write capability for this action")
    if (name === "nova_write_tool" && input.mode !== "agent") throw new Error("Connected writes require Agent mode")
    await input.assert(toolCapability(tool.name, tool))
    const validated = validateArguments(tool.parameters, args.arguments) as Record<string, unknown>
    return requestHarnessComposio<Record<string, unknown>>("execute", input.token, { toolName: tool.name, arguments: validated }, input.signal)
  } }
}
