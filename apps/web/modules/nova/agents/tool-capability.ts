import { canonicalAccess, classifyComposioTool } from "@super/agent-runtime"
import type { CapabilityTool } from "./capabilities"

export function isBotAgentTool(name: string): boolean {
  return name.startsWith("nova_memory_") || name === "nova_history_search" || name.startsWith("nova_skill_") || ["nova_discover_tools", "nova_read_tool", "nova_write_tool"].includes(name)
}

export function toolCapability(name: string, connected?: { toolkit: string; requiresApproval?: boolean }): CapabilityTool {
  if (connected) return { name, domain: "integrations", toolkit: connected.toolkit, access: classifyComposioTool(name, connected.requiresApproval) === "read" ? "read" : "write" }
  if (name.startsWith("nova_memory_")) return { name, domain: "memory", access: ["nova_memory_list"].includes(name) ? "read" : "write" }
  if (name === "nova_history_search") return { name, domain: "history", access: "read" }
  if (name.startsWith("nova_skill_") || ["nova_discover_tools", "nova_read_tool", "nova_write_tool"].includes(name)) return { name, domain: "coordination", access: name === "nova_write_tool" ? "write" : "read" }
  if (["exa_search", "firecrawl_search", "contextdev_search"].includes(name)) return { name, domain: "web", access: "read" }
  if (name.startsWith("nova_browser_")) return { name, domain: "browser", access: canonicalAccess(name) }
  if (name.startsWith("computer_")) return { name, domain: "computer", access: name === "computer_run_steps" ? "write" : "read" }
  if (name.startsWith("nova_github_")) return { name, domain: "integrations", toolkit: "github", access: "read" }
  if (["find_connected_read_tools", "read_connected_app"].includes(name)) return { name, domain: "integrations", access: "read" }
  if (["question", "todowrite", "delegate", "task"].includes(name)) return { name, domain: "coordination", access: "state" }
  return { name, domain: "workspace", access: name === "skill" ? "read" : canonicalAccess(name) }
}
