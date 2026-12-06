import { codexEffortSchema, type CodexModel } from "../nova/codex/models"
import { ALL_MODELS, HARNESS_PROVIDERS, findModel, type HarnessProvider, type NovaModelEntry, type NovaEffort } from "./models"

export type ProviderConfiguration = {
  credential: string
  baseUrl?: string
  description: string
}

// Environment variable names used by the terminal harness /api/ai/chat handler.
// This is setup documentation, not a claim that a credential is configured.
export const PROVIDER_CONFIGURATION: Record<HarnessProvider, ProviderConfiguration> = {
  local: { credential: "Local CLI sign-in", description: "Uses the installed agent and its default model on your computer." },
  codex: { credential: "ChatGPT subscription", description: "Connect Codex with device authorization. Account models and reasoning levels are loaded from OpenAI; encrypted credentials stay on Nova’s backend." },
  "codex-agent": { credential: "ChatGPT subscription", description: "Codex agent sessions. Runs a persistent Codex app-server per thread with vault-backed ChatGPT credentials and Nova gateway tools." },
  "claude-code-agent": { credential: "Claude setup token or API key", description: "Claude Code agent sessions. Runs a persistent `claude` process per thread in stream-json mode; connect a setup token (sk-ant-oat…) or Anthropic API key under the claude-code provider, or set CLAUDE_CODE_OAUTH_TOKEN / ANTHROPIC_API_KEY on the server." },
  "gemini-agent": { credential: "Google API key", description: "Gemini CLI agent sessions over ACP (`gemini --experimental-acp`). Uses the connected google provider key as GEMINI_API_KEY, or the server's GEMINI_API_KEY / GOOGLE_API_KEY." },
  "opencode-agent": { credential: "OpenCode credential", description: "OpenCode agent sessions over ACP (`opencode acp`). Uses the connected opencode provider key as OPENCODE_API_KEY, or the server's OpenCode auth/env configuration." },
  "droid-agent": { credential: "Factory CLI login", description: "Factory Droid agent sessions (`droid exec` stream-jsonrpc). Uses the server's `droid` login (~/.factory credentials) or FACTORY_API_KEY." },
  "cursor-agent": { credential: "Cursor API key", description: "Cursor Cloud Agent sessions (Cloud Agents API v1). Uses the connected cursor provider key; durable agents persist per thread with follow-up runs and SSE streaming." },
  "devin-agent": { credential: "Devin API key + org", description: "Devin agent sessions (Devin API v3). Set DEVIN_API_KEY and DEVIN_ORG_ID on the server; sessions accept follow-up messages and are polled for status." },
  neon: { credential: "NEON_AI_GATEWAY_TOKEN", baseUrl: "NEON_AI_GATEWAY_BASE_URL", description: "Branch-scoped Neon gateway. Configure the bare HTTPS branch URL (no API path) and a branch token with ai_gateway:invoke on the harness server, not a Neon management API key. Model availability and credits depend on your Neon project. Claude uses Messages, OpenAI uses Responses, and other models use Chat Completions. Gemini structured output and multi-step tools are currently unsupported; Responses tool continuations may fail upstream." },
  supercode: { credential: "CONCENTRATEAI_API_KEY", description: "Managed cloud models. Access is subject to your harness plan and usage limits." },
  concentrateai: { credential: "CONCENTRATEAI_API_KEY", description: "ConcentrateAI gateway. Nova uses the harness credential; without a forwarded personal key, the cloud allowlist applies." },
  mergedev: { credential: "MERGE_DEV_API_KEY", description: "Merge Dev's OpenAI-compatible gateway, configured on the harness server." },
  google: { credential: "GOOGLE_GENERATIVE_AI_API_KEY", description: "Google Gemini through the harness's Google Generative AI integration." },
  minimax: { credential: "MINIMAX_API_KEY", description: "MiniMax models through the harness's MiniMax integration." },
  nvidia: { credential: "NVIDIA_API_KEY", description: "NVIDIA NIM inference, configured on the harness server." },
  openrouter: { credential: "OPENROUTER_API_KEY", description: "OpenRouter's model gateway, configured on the harness server." },
  orcarouter: { credential: "ORCAROUTER_API_KEY", description: "OrcaRouter's model gateway, including automatic model routing." },
  cursor: { credential: "CURSOR_API_KEY", baseUrl: "https://api.cursor.com", description: "Cursor Cloud Agents. Your key is encrypted by Nova and used only to launch and stream Cursor cloud-agent runs." },
  opencode: { credential: "OPENCODE_API_KEY", baseUrl: "https://opencode.ai/inference", description: "OpenCode Go inference. Your key is encrypted by Nova and used to load the live model catalog and stream requests against your Go allowance." },
  vercel: { credential: "VERCEL_AI_GATEWAY_API_KEY", baseUrl: "https://ai-gateway.vercel.sh/v1", description: "Vercel AI Gateway. Use the saved provider key to discover models and stream OpenAI-compatible requests." },
  cloudflare: { credential: "CLOUDFLARE_API_TOKEN", baseUrl: "https://gateway.ai.cloudflare.com/v1", description: "Cloudflare AI Gateway. Configure the gateway base URL and token for OpenAI-compatible inference." },
  ollama: { credential: "OLLAMA_API_KEY", baseUrl: "https://ollama.com/v1", description: "Ollama Cloud. Use the provider key to load the live model catalog and stream OpenAI-compatible requests." },
  bedrock: { credential: "BEDROCK_API_KEY", description: "Amazon Bedrock gateway. Configure the provider endpoint and key used by your Bedrock-compatible route." },
  baseten: { credential: "BASETEN_API_KEY", baseUrl: "https://inference.baseten.co/v1", description: "Baseten inference. Use the provider key with its OpenAI-compatible endpoint." },
  fireworks: { credential: "FIREWORKS_API_KEY", baseUrl: "https://api.fireworks.ai/inference/v1", description: "Fireworks AI inference. Use the provider key with its OpenAI-compatible endpoint." },
  together: { credential: "TOGETHER_API_KEY", baseUrl: "https://api.together.xyz/v1", description: "Together AI inference. Use the provider key with its OpenAI-compatible endpoint." },
  deepinfra: { credential: "DEEPINFRA_API_KEY", baseUrl: "https://api.deepinfra.com/v1/openai", description: "DeepInfra inference. Use the provider key with its OpenAI-compatible endpoint." },
  kimi: { credential: "MOONSHOT_API_KEY", baseUrl: "https://api.moonshot.ai/v1", description: "Kimi Code inference. Use the provider key with its OpenAI-compatible endpoint." },
  "zai-coding": { credential: "ZAI_API_KEY", baseUrl: "https://api.z.ai/api/coding/paas/v4", description: "GLM Coding Plan. Use the provider key with its OpenAI-compatible endpoint." },
  anthropic: { credential: "ANTHROPIC_API_KEY", baseUrl: "https://api.anthropic.com", description: "Anthropic Messages API. Nova uses the provider key with Anthropic's native messages endpoint." },
  openai: { credential: "OPENAI_API_KEY", baseUrl: "https://api.openai.com/v1", description: "OpenAI API. Use the provider key with the OpenAI-compatible models and chat endpoints." },
  xai: { credential: "XAI_API_KEY", baseUrl: "https://api.x.ai/v1", description: "xAI API. Use the provider key with its OpenAI-compatible endpoint." },
  meta: { credential: "META_API_KEY", description: "Meta Model API. Configure the provider's compatible endpoint and API key." },
  custom: { credential: "CUSTOM_PROVIDER_API_KEY", description: "Custom provider endpoint. Supply the base URL, API key, and optional headers for the target service." },
}

export function parseModelSelection(raw: string | null): { provider: HarnessProvider; model: string; effort?: NovaEffort } | null {
  if (!raw) return null
  try {
    const selection: unknown = JSON.parse(raw)
    if (!selection || typeof selection !== "object" || !("provider" in selection) || !("model" in selection)) return null
    if (typeof selection.provider !== "string" || typeof selection.model !== "string") return null
    if (selection.model.length < 1 || selection.model.length > 128) return null
    const effort = "effort" in selection ? codexEffortSchema.safeParse(selection.effort) : null
    if (selection.provider === "codex") return { provider: "codex", model: selection.model, ...(effort?.success ? { effort: effort.data } : {}) }
    if (selection.provider === "codex-agent") return { provider: "codex-agent", model: selection.model }
    if (selection.provider === "claude-code-agent") return { provider: "claude-code-agent", model: selection.model }
    if (selection.provider === "gemini-agent") return { provider: "gemini-agent", model: selection.model }
    if (selection.provider === "opencode-agent") return { provider: "opencode-agent", model: selection.model }
    if (selection.provider === "droid-agent") return { provider: "droid-agent", model: selection.model }
    if (selection.provider === "cursor-agent") return { provider: "cursor-agent", model: selection.model }
    if (selection.provider === "devin-agent") return { provider: "devin-agent", model: selection.model }
    if (selection.provider === "local") return { provider: "local", model: selection.model }
    const entry = findModel(selection.provider, selection.model)
    return entry ? { provider: entry.provider, model: entry.id, ...(effort?.success && effort.data !== "none" && effort.data !== "minimal" ? { effort: effort.data } : {}) } : null
  } catch {
    return null
  }
}

export function codexModelEntries(models: CodexModel[]): NovaModelEntry[] {
  return models.map((model) => ({ id: model.id, provider: "codex", label: model.label, desc: model.description }))
}

export function filterSettingsModels(query: string, provider: HarnessProvider | "all", codexModels: CodexModel[] = []): NovaModelEntry[] {
  const search = query.trim().toLowerCase()
  return [...codexModelEntries(codexModels), ...ALL_MODELS].filter((model) => {
    if (provider !== "all" && model.provider !== provider) return false
    const label = HARNESS_PROVIDERS.find((item) => item.id === model.provider)?.label ?? model.provider
    return !search || `${model.label} ${model.id} ${model.desc} ${label}`.toLowerCase().includes(search)
  })
}
