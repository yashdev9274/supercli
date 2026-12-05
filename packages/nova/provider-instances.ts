import { z } from "zod"

/**
 * ProviderInstance registry (plan Part 0) — one declarative description of
 * every AI connection Nova knows about, shared by web and CLI surfaces.
 *
 * `kind: "model"`  → inference-only connection feeding Lane A (cloud/BYOK).
 * `kind: "agent"`  → drives an external coding agent via `agentTransport`
 *                    (Lane B); the agent owns its loop, Nova owns tools.
 *
 * `credentialSource` says where secrets come from — Nova never invents a
 * second credential path; each value maps to an existing store.
 */

export const providerKindSchema = z.enum(["model", "agent"])
export type ProviderKind = z.infer<typeof providerKindSchema>

export const credentialSourceSchema = z.enum([
  "supercode-cloud",   // Nova-managed inference credential
  "byok-key",          // user-supplied API key (Settings → Models)
  "chatgpt-vault",     // codex-runtime credential vault (device sign-in)
  "local-cli-login",   // the provider CLI's own login on this machine
  "desktop-session",   // paired desktop / companion session
  "env",               // server environment variables
])
export type CredentialSource = z.infer<typeof credentialSourceSchema>

export const agentTransportSchema = z.enum([
  "codex-app-server",  // codex app-server JSONL stdio (thread/start, turn/start)
  "claude-sdk",        // Claude Agent SDK / stream-json
  "opencode-acp",      // OpenCode serve / ACP
  "acp",               // generic Agent Client Protocol over stdio (gemini --experimental-acp, …)
  "droid-exec",        // Factory Droid exec-json
  "gemini-stream",     // Gemini CLI stream-json
  "cursor-remote",     // cursor-agent / Cloud Agents API
  "devin-api",         // Devin API session + poll
])
export type AgentTransport = z.infer<typeof agentTransportSchema>

export const agentCapabilitiesSchema = z.object({
  streaming: z.boolean(),
  toolUse: z.boolean(),
  approvals: z.boolean(),
  resume: z.boolean(),        // native session/thread resume after restart
  mcpInjection: z.boolean(),  // can receive the Nova Agent Gateway
  sandboxedWrites: z.boolean(),
}).strict()
export type AgentCapabilities = z.infer<typeof agentCapabilitiesSchema>

export const providerInstanceSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  label: z.string().min(1).max(200),
  kind: providerKindSchema,
  credentialSource: credentialSourceSchema,
  agentTransport: agentTransportSchema.nullable(),
  capabilities: agentCapabilitiesSchema,
  /** Where this provider is executable: web cloud turns, desktop local, or both. */
  surfaces: z.array(z.enum(["web", "desktop", "cli"])).min(1),
  status: z.enum(["ready", "unimplemented", "experimental"]),
}).strict()
export type ProviderInstance = z.infer<typeof providerInstanceSchema>

const modelCaps = (over: Partial<AgentCapabilities> = {}): AgentCapabilities => ({
  streaming: true, toolUse: false, approvals: false, resume: false,
  mcpInjection: false, sandboxedWrites: false, ...over,
})

const agentCaps = (over: Partial<AgentCapabilities> = {}): AgentCapabilities => ({
  streaming: true, toolUse: true, approvals: true, resume: true,
  mcpInjection: true, sandboxedWrites: true, ...over,
})

/**
 * Static catalog of known providers. `status: "unimplemented"` entries are
 * connections that exist in Settings but have no working transport yet —
 * the registry makes that explicit instead of scattering `webTransport`
 * checks across the codebase.
 */
export const PROVIDER_CATALOG: ProviderInstance[] = [
  // ── Lane A: Nova-managed and BYOK inference ──────────────────────────
  {
    id: "supercode", label: "Supercode Cloud", kind: "model",
    credentialSource: "supercode-cloud", agentTransport: null,
    capabilities: modelCaps(), surfaces: ["web", "desktop", "cli"], status: "ready",
  },
  {
    id: "openrouter", label: "OpenRouter (BYOK)", kind: "model",
    credentialSource: "byok-key", agentTransport: null,
    capabilities: modelCaps(), surfaces: ["web", "desktop", "cli"], status: "ready",
  },
  {
    id: "kimi", label: "Kimi (BYOK)", kind: "model",
    credentialSource: "byok-key", agentTransport: null,
    capabilities: modelCaps(), surfaces: ["web", "desktop", "cli"], status: "ready",
  },
  {
    id: "zai-coding", label: "Z.ai Coding (BYOK)", kind: "model",
    credentialSource: "byok-key", agentTransport: null,
    capabilities: modelCaps(), surfaces: ["web", "desktop", "cli"], status: "ready",
  },
  // ── Lane B: coding agents ────────────────────────────────────────────
  {
    id: "codex", label: "Codex", kind: "agent",
    credentialSource: "chatgpt-vault", agentTransport: "codex-app-server",
    capabilities: agentCaps(), surfaces: ["web", "desktop", "cli"], status: "ready",
  },
  {
    id: "claude-code", label: "Claude Code", kind: "agent",
    credentialSource: "byok-key", agentTransport: "claude-sdk",
    capabilities: agentCaps({ resume: true }), surfaces: ["web", "desktop", "cli"], status: "ready",
  },
  {
    id: "opencode", label: "OpenCode", kind: "agent",
    credentialSource: "byok-key", agentTransport: "opencode-acp",
    capabilities: agentCaps(), surfaces: ["web", "desktop", "cli"], status: "experimental",
  },
  {
    id: "factory-droid", label: "Factory Droid", kind: "agent",
    credentialSource: "local-cli-login", agentTransport: "droid-exec",
    capabilities: agentCaps({ resume: true }), surfaces: ["web", "desktop", "cli"], status: "experimental",
  },
  {
    id: "gemini", label: "Gemini CLI", kind: "agent",
    credentialSource: "byok-key", agentTransport: "acp",
    capabilities: agentCaps({ resume: false }), surfaces: ["web", "desktop", "cli"], status: "experimental",
  },
  {
    id: "cursor", label: "Cursor", kind: "agent",
    credentialSource: "byok-key", agentTransport: "cursor-remote",
    capabilities: agentCaps({ resume: true, mcpInjection: true, approvals: false }), surfaces: ["web", "desktop"], status: "experimental",
  },
  {
    id: "devin", label: "Devin", kind: "agent",
    credentialSource: "env", agentTransport: "devin-api",
    capabilities: agentCaps({ toolUse: false, approvals: false, mcpInjection: false }), surfaces: ["web"], status: "experimental",
  },
  // ── Model connections that are not agent transports ─────────────────
  {
    id: "github-copilot", label: "GitHub Copilot", kind: "model",
    credentialSource: "byok-key", agentTransport: null,
    capabilities: modelCaps(), surfaces: ["web", "desktop"], status: "unimplemented",
  },
  {
    id: "supergrok", label: "SuperGrok", kind: "model",
    credentialSource: "byok-key", agentTransport: null,
    capabilities: modelCaps(), surfaces: ["web", "desktop"], status: "unimplemented",
  },
]

const byId = new Map(PROVIDER_CATALOG.map((p) => [p.id, p]))

export function providerInstance(id: string): ProviderInstance | undefined {
  return byId.get(id)
}

/** Agent providers with a working transport on the given surface. */
export function agentProviders(surface: "web" | "desktop" | "cli"): ProviderInstance[] {
  return PROVIDER_CATALOG.filter((p) =>
    p.kind === "agent" && p.agentTransport !== null && p.status === "ready" && p.surfaces.includes(surface))
}
