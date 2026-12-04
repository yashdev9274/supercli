"use client"

import { useEffect, useSyncExternalStore } from "react"
import { novaClientPlatform } from "@super/nova/client-platform"
import { LocalCodexClient, readLocalEvents } from "./codex-local"
import type { TimelineMessage } from "./types"
import { localOpenCodeCatalogSchema, type LocalOpenCodeCatalog } from "@super/nova/local-opencode"

const histories = new Map<string, TimelineMessage[]>()
export function localAgentMessages(userId: string, sessionId: string) { return histories.get(`${userId}:${sessionId}`) ?? [] }
export function appendLocalAgentMessage(userId: string, message: TimelineMessage) {
  const key = `${userId}:${message.sessionId}`
  histories.set(key, [...(histories.get(key) ?? []), message].slice(-100))
}

type Agent = { id: string; label: string }
type LocalAgentClient = Pick<LocalCodexClient, "agents" | "openCodeCatalog"> & {
  agentTurn: (provider: string, content: string, signal: AbortSignal, workspaceId?: string) => ReturnType<LocalCodexClient["agentTurn"]>
}
type Connection = { client: LocalAgentClient | null; agents: Agent[]; disabled: Record<string, boolean>; hiddenModels: Record<string, boolean>; opencode: LocalOpenCodeCatalog | null; discoveryError: string | null }
const empty: Connection = { client: null, agents: [], disabled: {}, hiddenModels: {}, opencode: null, discoveryError: null }
let state = empty
const listeners = new Set<() => void>()
let discovering: Promise<void> | null = null
function desktopAgentClient(): LocalAgentClient | null {
  const request = novaClientPlatform()?.localAgentRequest
  if (!request) return null
  return {
    agents: () => readDesktopLocalAgents(),
    async openCodeCatalog() {
      const response = await fetch("/desktop/opencode-catalog", { cache: "no-store" })
      if (!response.ok) throw new Error("Local OpenCode catalog unavailable")
      return localOpenCodeCatalogSchema.parse(await response.json())
    },
    async *agentTurn(provider, content, signal, workspaceId) {
      const input = provider.startsWith("opencode:") ? { provider: "opencode", model: provider.slice(9), content, workspaceId } : { provider, content, workspaceId }
      const response = await request(input, signal)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new Error(typeof error.error === "string" ? error.error : "Local agent unavailable. Retry or restart Nova.")
      }
      if (!response.body || !response.headers.get("content-type")?.startsWith("application/x-ndjson")) throw new Error("Invalid local agent stream")
      yield* readLocalEvents(response.body, signal)
    },
  }
}
export async function connectDesktopLocalAgents() {
  const desktop = desktopAgentClient()
  if (desktop) {
    setLocalAgentConnection(desktop, await desktop.agents())
    return
  }
  const connect = novaClientPlatform()?.connectLocalCodex
  if (!connect) throw new Error("Pair the local companion below first.")
  const connection = await connect()
  const client = new LocalCodexClient(connection.port, window.location.origin)
  await client.pair(connection.code)
  setLocalAgentConnection(client, await client.agents())
}
export function setLocalAgentConnection(client: LocalAgentClient | null, agents: Agent[] = []) {
  let preferences = { disabled: state.disabled, hiddenModels: state.hiddenModels }
  try {
    const stored = JSON.parse(localStorage.getItem("nova:local-agent-preferences") ?? "null")
    const flags = (value: unknown): value is Record<string, boolean> => Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((flag) => typeof flag === "boolean"))
    if (stored && flags(stored.disabled) && flags(stored.hiddenModels)) preferences = stored
  } catch {}
  state = { ...state, client, agents, discoveryError: null, disabled: preferences.disabled ?? {}, hiddenModels: preferences.hiddenModels ?? {} }
  for (const listener of listeners) listener()
  if (agents.some((agent) => agent.id === "opencode")) void refreshLocalOpenCodeCatalog()
}
export function localAgentEnabled(id: string) { const provider = id.startsWith("opencode:") ? "opencode" : id; return Boolean(state.client && state.agents.some((agent) => agent.id === provider) && !state.disabled[provider] && !state.hiddenModels[id]) }
export async function refreshLocalOpenCodeCatalog() {
  try {
    const catalog = state.client ? await state.client.openCodeCatalog() : novaClientPlatform()?.connectLocalCodex ? await fetch("/desktop/opencode-catalog", { cache: "no-store" }).then(async (response) => { if (!response.ok) throw new Error("Unavailable"); return localOpenCodeCatalogSchema.parse(await response.json()) }) : null
    state = { ...state, opencode: catalog }
    for (const listener of listeners) listener()
  } catch { /* Existing catalog remains usable during a temporary bridge failure. */ }
}
export function setLocalAgentEnabled(id: string, enabled: boolean, model = false) {
  const key = model ? "hiddenModels" : "disabled"
  state = { ...state, [key]: { ...state[key], [id]: !enabled } }
  try { localStorage.setItem("nova:local-agent-preferences", JSON.stringify({ disabled: state.disabled, hiddenModels: state.hiddenModels })) } catch {}
  for (const listener of listeners) listener()
}
export function localAgentConnection() { return state }
export async function readDesktopLocalAgents(fetcher: typeof fetch = fetch): Promise<Agent[]> {
  const response = await fetcher("/desktop/local-agents", { cache: "no-store" })
  if (!response.ok) throw new Error("Could not detect local agents. Restart Nova and retry.")
  // An older sidecar may serve the SPA for an unknown route. WKWebView's json()
  // reports only 'The string did not match the expected pattern' for that HTML.
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Nova’s local agent service needs a restart. Restart Nova, then refresh local agents.")
  let value: { agents?: Agent[] }
  try { value = JSON.parse(await response.text()) } catch { throw new Error("Nova returned an invalid local agent response. Restart Nova and retry.") }
  if (!value || !Array.isArray(value.agents) || !value.agents.every((agent) => agent && typeof agent.id === "string" && typeof agent.label === "string")) throw new Error("Invalid local agent discovery response")
  return value.agents
}
export async function refreshDesktopLocalAgents() {
  if (novaClientPlatform()?.connectLocalCodex) {
    setLocalAgentConnection(desktopAgentClient() ?? state.client, await readDesktopLocalAgents())
    return
  }
  if (state.client) {
    setLocalAgentConnection(state.client, await state.client.agents())
    return
  }
}
export function useLocalAgentConnection() {
  useEffect(() => {
    if (!novaClientPlatform()?.connectLocalCodex || discovering) return
    discovering = refreshDesktopLocalAgents().catch((cause) => {
      state = { ...state, discoveryError: cause instanceof Error ? cause.message : "Could not detect local agents" }
      for (const listener of listeners) listener()
    }).finally(() => { discovering = null })
  }, [])
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => state, () => empty)
}
