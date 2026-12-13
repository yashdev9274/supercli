import { API_KEY_PROVIDER_IDS } from "../../nova-web/provider-integrations"
import { agentCapabilities, restrictedCapabilities } from "./capabilities"
import { executionHost } from "./host-contract"

export type RuntimeCapability = { capability: string; support: "supported" | "limited" | "unavailable"; detail: string }
export function agentCapabilityMatrix(agent: { provider?: string | null; executionHost?: unknown; capabilities?: unknown }, flags: { background: boolean; skills: boolean; discovery: boolean }): RuntimeCapability[] {
  const provider = agent.provider || "supercode"
  const local = provider === "local", native = ["codex-agent", "claude-code-agent", "gemini-agent", "opencode-agent", "droid-agent", "cursor-agent", "devin-agent"].includes(provider)
  const hosted = ["supercode", "concentrateai", "mergedev", "orcarouter", "codex", "cursor", "opencode", "claude-code", ...API_KEY_PROVIDER_IDS].includes(provider)
  const desktop = executionHost(agent.executionHost).kind === "desktop"
  const policy = agentCapabilities(agent.capabilities)
  const blocked = !hosted && !native && !local || (restrictedCapabilities(policy) && (native || local)) || (desktop && (native || local || policy.computer === "none"))
  const entry = (capability: string, enabled: boolean, detail: string, limited = false): RuntimeCapability => ({ capability, support: blocked || !enabled ? "unavailable" : limited ? "limited" : "supported", detail: blocked ? "This provider/host/permission combination cannot execute. Select a compatible hosted model." : detail })
  return [
    entry("Attachments", !local && policy.workspace !== "none", "Text snapshots and supported references; image understanding depends on the selected model.", true),
    entry("Workspace", policy.workspace !== "none", local ? "Companion workspace; no restricted bot permissions are supported." : native ? "Provider-owned workspace; restricted profiles are refused." : "Authorized snapshots, sandbox or bound desktop workspace only.", true),
    entry("Tools", hosted || native, native ? "Provider-owned tools; Nova's hosted discovery catalog is unavailable." : flags.discovery ? "Agent-scoped discovery; tool access is rechecked on invocation." : "Existing authorized tool catalog; scoped discovery is disabled.", native),
    entry("Curated memory", policy.memory !== "none", "Nova database facts and permitted context; native/local memory tools are unavailable.", native || local),
    entry("Pinned skills", hosted && flags.skills, "Reviewed per-agent versions, immutable run pins and current permission checks. Workspace skills remain separate."),
    entry("Browser", hosted && policy.browser && !desktop, "Shared public browser requires an explicit user grant; authenticated managed profiles are not implemented.", true),
    entry("Computer", hosted && desktop && policy.computer !== "none", "Interactive authorized host required. Sleeping/offline computers are unavailable.", true),
    entry("Background", hosted && !desktop && flags.background, "Cloud hosted tasks only; availability, credentials, cancellation and capacity are checked at claim time."),
    entry("Resume", hosted, native ? "Provider-specific continuity is separate; no generic durable hosted resume." : "Canonical conversation, approval checkpoints and receipts. Uncertain effects require owner review.", true),
    entry("Device-local memory", false, "Unavailable. No SQLite replica, offline writes or multi-device synchronization is enabled."),
  ]
}
