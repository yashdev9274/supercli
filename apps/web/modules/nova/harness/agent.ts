import { capabilityAllows, type AgentCapabilities, type CapabilityTool } from "../agents/capabilities"
import { isBotAgentTool, toolCapability } from "../agents/tool-capability"
import { canonicalAccess, classifyComposioTool, responsePolicy } from "@super/agent-runtime"
import { streamTurn, type BridgeInput } from "./local"
import { createNovaSessionTools, type SessionAdapters } from "./session-tools"
import {
  type HarnessChatMessage,
  type HarnessChatTool,
  type HarnessStreamEvent,
} from "./client"
import { requestHarnessComposio, type ComposioTool } from "./composio-client"
import { toolsAllowedForMode } from "./tool-policy"
import { multiplexEvents } from "./event-stream"
import type { SubagentEvent } from "./subagent-events"
import { createVoiceReadTools } from "./voice-tools"
import { createAgentToolDiscovery, rankTools } from "./tool-discovery"

/** Cap tools sent to the model to avoid overflowing context / provider limits. */
const MAX_TOOLS_TO_MODEL = 64

export type HarnessAgentEvent = HarnessStreamEvent | SubagentEvent | {
  type: "tool-result"
  toolName: string
  toolCallId: string
  status: "completed" | "failed" | "denied"
  message: string
}

/** Flatten multimodal / unknown content so the terminal harness never sees non-strings. */
export function flattenHarnessContent(content: HarnessChatMessage["content"]): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (!part || typeof part !== "object") return ""
        if ("text" in part && typeof part.text === "string") return part.text
        return ""
      })
      .filter(Boolean)
      .join("\n")
  }
  if (content == null) return ""
  try {
    return JSON.stringify(content)
  } catch {
    return ""
  }
}

function preferTools(tools: ComposioTool[], mode: string): ComposioTool[] {
  const allowed = toolsAllowedForMode(mode, tools) as ComposioTool[]
  // Prefer GitHub/Linear/Slack list+get tools first so the model actually sees them.
  const rank = (name: string) => {
    const n = name.toUpperCase()
    if (n.includes("GITHUB") && (n.includes("PULL") || n.includes("LIST") || n.includes("GET"))) return 0
    if (n.includes("LINEAR") && (n.includes("LIST") || n.includes("GET"))) return 1
    if (n.includes("SLACK") && (n.includes("LIST") || n.includes("GET"))) return 2
    if (n.includes("LIST") || n.includes("GET") || n.includes("SEARCH")) return 3
    return 5
  }
  const groups = new Map<string, ComposioTool[]>()
  for (const tool of [...allowed].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))) {
    const group = groups.get(tool.toolkit) ?? []
    group.push(tool)
    groups.set(tool.toolkit, group)
  }
  // Round-robin prevents a large GitHub catalog from hiding all other apps.
  const ordered: ComposioTool[] = []
  for (let index = 0; ordered.length < allowed.length; index++) {
    for (const group of groups.values()) {
      if (group[index]) ordered.push(group[index]!)
    }
  }
  return ordered
}

export type ChatTransport = import("./client").DurableChatTransport

export async function* streamHarnessAgent(input: {
  capabilityPolicy?: AgentCapabilities
  assertCapability?: (tool: CapabilityTool) => Promise<void>
  loadCapabilities?: () => Promise<AgentCapabilities>
  onCapabilitiesAvailable?: (tools: CapabilityTool[]) => void
  responseStyle?: "voice"
  chatTransport?: ChatTransport
  journal?: BridgeInput["journal"]
  checkpoint?: (input: Pick<BridgeInput, "messages" | "tools" | "provider" | "model" | "mode">) => Promise<Pick<BridgeInput, "messages" | "tools" | "provider" | "model" | "mode">>
  childTransport?: SessionAdapters["childTransport"]
  saveState?: SessionAdapters["saveState"]
  unattended?: boolean
  /** Connected app authorization is independent of inference authorization. */
  skipConnectedTools?: boolean
  token: string
  messages: HarnessChatMessage[]
  provider: string
  model: string
  signal?: AbortSignal
  /** chat = reads only; agent = reads + writes; plan = reads only */
  mode?: string
  /** Max agent-loop rounds for this turn (defaults to the response policy). */
  budget?: number
  /** Extra tools (e.g. native GitHub) always available on Nova web. */
  extraTools?: HarnessChatTool[]
  /** Cloud coding runs expose only their isolated workspace tools. */
  isolatedTools?: boolean
  executeExtraTool?: (
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<Record<string, unknown>>
}): AsyncGenerator<HarnessAgentEvent> {
  input.signal?.throwIfAborted()
  const mode = (input.mode ?? "agent").toLowerCase()
  const policy = responsePolicy(flattenHarnessContent(input.messages.findLast((message) => message.role === "user")?.content ?? ""), mode)
  const personalTool = isBotAgentTool
  const permits = (tool: CapabilityTool) => !input.capabilityPolicy || capabilityAllows(input.capabilityPolicy, tool)
  const voiceReads = input.responseStyle === "voice" && mode === "chat" && !input.isolatedTools && !input.skipConnectedTools ? createVoiceReadTools(input.token, input.signal, { allows: (tool) => permits(toolCapability(tool.name, tool)), assert: (tool) => input.assertCapability?.(toolCapability(tool.name, tool)) ?? Promise.resolve() }) : null
  const catalog = input.isolatedTools || input.skipConnectedTools || voiceReads || policy.publicLookup ? { tools: [] as ComposioTool[] } : await requestHarnessComposio<{ tools: ComposioTool[] }>("tools", input.token, {}, input.signal)
  const available = new Map(catalog.tools.map((tool) => [tool.name, tool]))
  const authorized = preferTools(catalog.tools.filter((tool) => !personalTool(tool.name) && permits(toolCapability(tool.name, tool))), mode)
  const discovery = process.env.NOVA_AGENT_TOOL_DISCOVERY_ENABLED === "1" && input.capabilityPolicy && input.assertCapability && !input.isolatedTools && !input.skipConnectedTools && !voiceReads && !policy.publicLookup && input.capabilityPolicy.integrations !== "none"
    ? createAgentToolDiscovery({ catalog: catalog.tools, token: input.token, mode, policy: input.capabilityPolicy, loadPolicy: input.loadCapabilities, assert: input.assertCapability, signal: input.signal }) : null
  const relevant = discovery ? rankTools(authorized, flattenHarnessContent(input.messages.findLast((message) => message.role === "user")?.content ?? ""), 12) : []
  const ranked = discovery ? (relevant.length ? relevant : authorized.slice(0, 12)) : authorized.slice(0, MAX_TOOLS_TO_MODEL)
  const composioTools: HarnessChatTool[] = ranked.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }))
  const offeredExtraTools = (input.extraTools ?? []).filter((tool) => (!personalTool(tool.function.name) || Boolean(input.capabilityPolicy && input.assertCapability)) && permits(toolCapability(tool.function.name)))
  const extraTools = policy.publicLookup && policy.kind === "quick"
    ? offeredExtraTools.filter((tool) => ["exa_search", "firecrawl_search", "contextdev_search"].includes(tool.function.name))
    : offeredExtraTools
  const tools: HarnessChatTool[] = [...extraTools, ...composioTools, ...(discovery?.tools ?? []), ...(voiceReads?.tools.filter(() => !input.capabilityPolicy || input.capabilityPolicy.integrations !== "none") ?? [])]
  input.onCapabilitiesAvailable?.([...extraTools.map((tool) => toolCapability(tool.function.name)), ...(discovery ? authorized : ranked).map((tool) => toolCapability(tool.name, tool))])
  const toolkits = [...new Set(ranked.map((tool) => tool.toolkit).filter(Boolean))]

  const messages: HarnessChatMessage[] = [
    ...input.messages,
    {
      role: "system",
      content: `${input.capabilityPolicy ? "Bot agent" : "Nova thread"} host context: mode=${mode}. ${policy.publicLookup ? "This is a public web lookup; connected-app discovery was skipped for this turn." : `Available toolkits: ${toolkits.join(", ") || "none"}.`} Native capabilities: ${extraTools.map((tool) => tool.function.name).join(", ") || "none"}.
Execution target: ${input.isolatedTools ? "isolated cloud workspace; no laptop access or publication" : "web; no local filesystem or shell unless explicitly offered"}.
Connected GitHub and native GitHub may authorize different repositories. Discover accessible repositories rather than guessing names. Public research uses server-managed providers independently of app connections; cite returned URLs. Attachments are snapshots, not shell access. Browser apply proposals require full path= file fences and explicit user application. Terminal interaction, global skill installation and automatic mode escalation are unavailable; report those limits instead of simulating them.`,
    },
  ]

  yield {
    type: "status",
    phase: "connections",
    message: `${tools.length} tools available${toolkits.length ? ` · ${toolkits.join(", ")}` : ""}${extraTools.length ? input.isolatedTools ? " · cloud workspace" : " · native tools" : ""}`,
  }

  const bridge: BridgeInput = {
    ...input,
    messages,
    mode: mode === "chat" || mode === "plan" ? mode : "agent",
    tools: tools.map((schema) => ({
      ...schema,
      access: isBotAgentTool(schema.function.name) ? toolCapability(schema.function.name).access : schema.function.name === "computer_run_steps" ? "write" as const : ["computer_list_apps", "computer_list_windows", "computer_get_window_state"].includes(schema.function.name) ? "read" as const : voiceReads?.tools.some((tool) => tool.function.name === schema.function.name) ? "read" as const : extraTools.some((tool) => tool.function.name === schema.function.name)
        ? canonicalAccess(schema.function.name)
        : classifyComposioTool(schema.function.name, available.get(schema.function.name)?.requiresApproval) === "read" ? "read" as const : "write" as const,
    })),
    execute: async (name, args, signal) => {
      if (!tools.some((tool) => tool.function.name === name)) throw new Error("Tool was not offered")
      if (discovery?.tools.some((tool) => tool.function.name === name)) return discovery.execute(name, args)
      if (!["find_connected_read_tools", "read_connected_app"].includes(name)) await input.assertCapability?.(toolCapability(name, available.get(name)))
      if (voiceReads?.tools.some((tool) => tool.function.name === name)) return voiceReads.execute(name, args)
      if (extraTools.some((tool) => tool.function.name === name)) {
        if (!input.executeExtraTool) throw new Error("Missing native capability adapter")
        return input.executeExtraTool(name, args, signal)
      }
      if (!available.has(name)) throw new Error("Connected tool unavailable")
      return requestHarnessComposio<Record<string, unknown>>("execute", input.token, { toolName: name, arguments: args }, signal)
    },
  }
  if (new Set(bridge.tools.map((tool) => tool.function.name)).size !== bridge.tools.length) throw new Error("Duplicate capability names")
  bridge.approvalTools = bridge.tools.filter((tool) => ["write", "execute"].includes(tool.access) && (available.has(tool.function.name) || tool.function.name === "nova_write_tool")).map((tool) => tool.function.name)
  if (input.responseStyle === "voice" && mode === "chat") {
    const frozen = await input.checkpoint?.({ messages: bridge.messages, tools: bridge.tools, provider: bridge.provider, model: bridge.model, mode: bridge.mode })
    if (frozen && frozen.tools.some((tool) => !bridge.tools.some((current) => current.function.name === tool.function.name && current.access === tool.access))) throw new Error("Checkpoint capabilities are no longer available")
    yield* streamTurn({ ...bridge, ...frozen })
    return
  }
  yield* multiplexEvents<HarnessAgentEvent>(async function* (emit, signal) {
    const session = createNovaSessionTools({ ...bridge, signal }, { ...input, onSubagentEvent: emit })
    const execute = bridge.execute
    const coordinationTools = policy.kind === "quick" ? session.tools.filter((tool) => tool.function.name === "question") : session.tools
    const allTools = [...bridge.tools, ...coordinationTools.filter((tool) => permits(toolCapability(tool.function.name)))]
    const frozen = await input.checkpoint?.({ messages: bridge.messages, tools: allTools, provider: bridge.provider, model: bridge.model, mode: bridge.mode })
    if (frozen && frozen.tools.some((tool) => !allTools.some((current) => current.function.name === tool.function.name && current.access === tool.access))) throw new Error("Checkpoint capabilities are no longer available")
    yield* streamTurn({
      ...bridge,
      ...frozen,
      signal,
      tools: frozen?.tools ?? allTools,
      execute: async (name, args, signal) => {
        if (!allTools.some((tool) => tool.function.name === name)) throw new Error("Tool was not offered")
        if (session.tools.some((tool) => tool.function.name === name)) {
          await input.assertCapability?.(toolCapability(name))
          return session.execute(name, args, signal)
        }
        return execute(name, args, signal)
      },
    })
  }, input.signal)
}
