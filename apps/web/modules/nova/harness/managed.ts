import { createInferenceFetch } from "@super/inference-meter/inference-meter"
import { computeCost } from "@super/inference-meter/pricing"
import { recordUsage } from "@super/inference-meter/track-usage"
import type {
  HarnessChatContentPart,
  HarnessChatMessage,
  HarnessChatTool,
  HarnessStreamEvent,
} from "./client"
import type { ChatTransport } from "./agent"

/**
 * Lane A remainder: in-process inference for Supercode-managed providers.
 * These used to POST /api/ai/chat on the CLI server; now the web process
 * calls the same upstreams directly while sharing the exact metering stack
 * (`@super/inference-meter` — plan gate, credit reservation/settlement,
 * usage events) against the same terminal database.
 *
 * neon / google / minimax still take the CLI hop: their branches use bespoke
 * SDKs (Vercel AI SDK multi-step, neon-service) rather than OpenAI chat
 * completions. openrouter / nvidia are BYOK credential providers and run
 * in-process already via `createProviderTransport`.
 */

type ManagedProvider = {
  envKey: string
  url: string
  defaultModel: string
  temperature?: number
  /** Server-key allowlist — models outside it require a user BYOK key. */
  allowlist?: Set<string>
  /** Retry once as non-streaming when the stream yields nothing usable. */
  nonStreamFallback?: boolean
}

const CLOUD_ALLOWED_MODELS = new Set([
  "deepseek-v4-flash",
  "glm-5.2",
  "glm-5.1",
  "kimi-k2-6",
  "minimax-m3",
  "hy3",
  "mimo-v2.5",
  "fireworks/nemotron-3-ultra-nvfp4",
  "kimi-k2-7-code",
  "kimi-k3",
  "stealth/ox-alpha",
])

const MANAGED_PROVIDERS: Record<string, ManagedProvider> = {
  supercode: {
    envKey: "CONCENTRATEAI_API_KEY",
    url: "https://api.concentrate.ai/v1/chat/completions",
    defaultModel: "deepseek-v4-flash",
    temperature: 0.7,
    allowlist: CLOUD_ALLOWED_MODELS,
    nonStreamFallback: true,
  },
  concentrateai: {
    envKey: "CONCENTRATEAI_API_KEY",
    url: "https://api.concentrate.ai/v1/chat/completions",
    defaultModel: "deepseek-v4-flash",
    temperature: 0.7,
    allowlist: CLOUD_ALLOWED_MODELS,
    nonStreamFallback: true,
  },
  mergedev: {
    envKey: "MERGE_DEV_API_KEY",
    url: "https://api-gateway.merge.dev/v1/openai/chat/completions",
    defaultModel: "anthropic/claude-opus-4-8",
  },
  orcarouter: {
    envKey: "ORCAROUTER_API_KEY",
    url: "https://api.orcarouter.ai/v1/chat/completions",
    defaultModel: "openai/gpt-4o-mini",
    temperature: 0.7,
  },
}

export function isManagedProvider(provider: string | null | undefined): boolean {
  return Boolean(provider && provider in MANAGED_PROVIDERS)
}

/** Transport + independent child transport for managed providers (subagents). */
export function managedTransportPair(userId: string): {
  chatTransport: ChatTransport
  childTransport: (signal?: AbortSignal) => Promise<ChatTransport>
} {
  return {
    chatTransport: createManagedChatTransport(userId),
    childTransport: async () => createManagedChatTransport(userId),
  }
}

const MODEL_MAX_TOKENS: Record<string, number> = {
  "moonshotai/kimi-k2.6": 384,
  "deepseek/deepseek-v4-flash": 8192,
  "deepseek-ai/deepseek-v4-flash": 8192,
  "minimax/minimax-m3": 1024,
  "minimax/minimax-m3.5": 1024,
  "minimax/minimax-m2.5": 1024,
  "minimaxai/minimax-m3": 1024,
  "z-ai/glm-5.1": 512,
  "deepseek-v4-flash": 8192,
  "kimi-k2-6": 8192,
  "glm-5.2": 4096,
  "glm-5.1": 4096,
  "minimax-m3": 8192,
  "hy3": 8192,
  "anthropic/claude-fable-5": 128000,
  "anthropic/claude-opus-5": 128000,
  "anthropic/claude-opus-4-7": 128000,
  "anthropic/claude-opus-4-8": 128000,
  "openai/gpt-5.5": 128000,
  "stealth/ox-alpha": 32768,
}

function getModelMaxTokens(model: string): number {
  return MODEL_MAX_TOKENS[model] ?? 8192
}

const UPSTREAM_TIMEOUT_MS = Number(process.env.SUPERCODE_UPSTREAM_TIMEOUT_MS) || 120_000

type AnyMessage = HarnessChatMessage & Record<string, unknown>

/** Drop assistant tool_calls that lack matching tool results (upstream 400s). */
function stripOrphanToolCalls(messages: HarnessChatMessage[]): HarnessChatMessage[] {
  const keepAssistant = new Set<number>()
  const validToolIds = new Set<string>()
  const toolIdsAfter = new Set<string>()
  const msgs = messages as AnyMessage[]
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!
    const id = m.role === "tool" && typeof m.tool_call_id === "string" ? m.tool_call_id : null
    if (id) { toolIdsAfter.add(id); continue }
    const tcs = Array.isArray(m.tool_calls) ? m.tool_calls as Array<{ id?: unknown }> : null
    if (!tcs) continue
    const ids = tcs.map((tc) => (typeof tc?.id === "string" ? tc.id : null)).filter((v): v is string => Boolean(v))
    if (ids.length === tcs.length && ids.every((tcId) => toolIdsAfter.has(tcId))) {
      keepAssistant.add(i)
      for (const tcId of ids) validToolIds.add(tcId)
    }
  }
  const out: HarnessChatMessage[] = []
  const activeToolIds = new Set<string>()
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]!
    const tcs = Array.isArray(m.tool_calls) ? m.tool_calls as Array<{ id?: unknown }> : null
    if (tcs) {
      if (!keepAssistant.has(i)) {
        if (typeof m.content === "string" && m.content.trim()) {
          const clone = { ...m }
          delete clone.tool_calls
          out.push(clone as HarnessChatMessage)
        }
        continue
      }
      for (const tc of tcs) if (typeof tc?.id === "string") activeToolIds.add(tc.id)
      out.push(m as HarnessChatMessage)
      continue
    }
    const id = m.role === "tool" && typeof m.tool_call_id === "string" ? m.tool_call_id : null
    if (id) {
      if (!validToolIds.has(id) || !activeToolIds.has(id)) continue
      activeToolIds.delete(id)
    }
    out.push(m as HarnessChatMessage)
  }
  return out
}

function joinText(value: unknown): string {
  if (value == null) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (Array.isArray(value)) return value.map(joinText).join("")
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>
    if (typeof obj.text === "string") return obj.text
    if (typeof obj.content === "string") return obj.content
  }
  return ""
}

/** Preserve multimodal parts; collapse to string when no media is present. */
function serializeContent(content: HarnessChatMessage["content"]): HarnessChatMessage["content"] {
  if (!Array.isArray(content)) return content ?? ""
  const parts: HarnessChatContentPart[] = []
  let hasMedia = false
  for (const part of content) {
    if (!part || typeof part !== "object") continue
    if (part.type === "text" && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text })
    } else if (part.type === "image_url") {
      hasMedia = true
      parts.push({ type: "image_url", image_url: part.image_url })
    } else if (part.type === "image" && typeof part.image === "string") {
      hasMedia = true
      parts.push({ type: "image_url", image_url: { url: part.image } })
    }
  }
  return hasMedia && parts.length > 0 ? parts : parts.map((p) => (p.type === "text" ? p.text : "")).join("\n")
}

function isStealthModel(model: string): boolean {
  return model.includes("stealth/ox-alpha")
}

function buildChatBody(input: {
  messages: HarnessChatMessage[]
  model: string
  tools?: HarnessChatTool[]
  provider: ManagedProvider
  stream: boolean
}) {
  const system = input.messages
    .filter((m) => m.role === "system")
    .map((m) => joinText(m.content))
    .filter(Boolean)
    .join("\n")
  const nonSystem = stripOrphanToolCalls(
    input.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role,
        content: serializeContent(m.content),
        ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}),
        ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}),
      })),
  )
  const model = input.model || input.provider.defaultModel
  const body: Record<string, unknown> = {
    model,
    messages: system ? [{ role: "system", content: system }, ...nonSystem] : nonSystem,
    max_tokens: getModelMaxTokens(model),
    stream: input.stream,
  }
  if (input.provider.temperature !== undefined) body.temperature = input.provider.temperature
  if (input.stream) body.stream_options = { include_usage: true }
  if (input.tools?.length && !isStealthModel(model)) body.tools = input.tools
  return { body, model }
}

type StreamStats = {
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  emittedToolCalls: boolean
  fullContent: string
  reasoningContent: string
}

const emptyStats = (): StreamStats => ({
  inputTokens: 0, outputTokens: 0, cachedInputTokens: 0,
  emittedToolCalls: false, fullContent: "", reasoningContent: "",
})

async function* parseChatSse(
  response: Response,
  signal?: AbortSignal,
): AsyncGenerator<HarnessStreamEvent, StreamStats> {
  const stats = emptyStats()
  if (!response.body) throw new Error("Provider returned no stream")
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const pendingToolCalls = new Map<number, { id: string; name: string; args: string }>()
  const seenCalls = new Set<string>()

  function* emitToolCall(name: string, args: Record<string, unknown>, id?: string): Generator<HarnessStreamEvent> {
    const key = `${name}:${JSON.stringify(args)}`
    if (!name || seenCalls.has(key)) return
    seenCalls.add(key)
    stats.emittedToolCalls = true
    yield { type: "tool-call", toolName: name, toolCallId: id || `call_${Date.now()}_${seenCalls.size}`, args }
  }
  function* flushPending(): Generator<HarnessStreamEvent> {
    for (const call of pendingToolCalls.values()) {
      if (!call.name) continue
      const raw = (call.args ?? "").trim()
      let args: Record<string, unknown> = {}
      try {
        const parsed = raw ? JSON.parse(raw) : {}
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed as Record<string, unknown>
      } catch { /* partial JSON — emit the name with empty args */ }
      yield* emitToolCall(call.name, args, call.id || undefined)
    }
    pendingToolCalls.clear()
  }

  function* processData(jsonStr: string): Generator<HarnessStreamEvent> {
    if (jsonStr === "[DONE]") return
    let data: Record<string, any>
    try { data = JSON.parse(jsonStr) } catch { return }
    const err = data?.error ?? data?.choices?.[0]?.error
    if (err) {
      const message = typeof err === "string" ? err : typeof err?.message === "string" ? err.message : "Upstream stream error"
      yield { type: "error", message }
      return
    }
    const choice = Array.isArray(data.choices) ? data.choices[0] : undefined
    const delta = choice?.delta
    if (delta) {
      const content = joinText(delta.content)
      if (content) {
        stats.fullContent += content
        yield { type: "text", content }
      }
      const reasoning = joinText(delta.reasoning_content) || joinText(delta.reasoning)
        || (Array.isArray(delta.reasoning_details) ? delta.reasoning_details.map(joinText).join("") : "")
      if (reasoning) {
        stats.reasoningContent += reasoning
        yield { type: "reasoning", content: reasoning }
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const index = typeof tc?.index === "number" ? tc.index : 0
          if (!pendingToolCalls.has(index)) pendingToolCalls.set(index, { id: "", name: "", args: "" })
          const slot = pendingToolCalls.get(index)!
          if (typeof tc.id === "string") slot.id = tc.id
          if (typeof tc.function?.name === "string") slot.name += tc.function.name
          if (typeof tc.function?.arguments === "string") slot.args += tc.function.arguments
        }
      }
    }
    if (choice?.finish_reason === "tool_calls") yield* flushPending()
    const usage = data.usage
    if (usage) {
      stats.inputTokens = usage.prompt_tokens ?? stats.inputTokens
      stats.outputTokens = usage.completion_tokens ?? stats.outputTokens
      stats.cachedInputTokens = Math.min(stats.inputTokens, usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0)
    }
  }

  try {
    while (true) {
      if (signal?.aborted) { await reader.cancel(); break }
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith("data:")) continue
        yield* processData(trimmed.slice(5).trim())
      }
    }
    buffer += decoder.decode()
    for (const line of buffer.split("\n")) {
      const trimmed = line.trim()
      if (trimmed.startsWith("data:")) yield* processData(trimmed.slice(5).trim())
    }
  } finally {
    yield* flushPending()
    reader.releaseLock()
  }
  return stats
}

async function* parseNonStreamCompletion(
  data: Record<string, any>,
): AsyncGenerator<HarnessStreamEvent, StreamStats> {
  const stats = emptyStats()
  const message = data?.choices?.[0]?.message ?? {}
  const content = joinText(message.content ?? message.reasoning_content ?? "")
  if (content) {
    stats.fullContent = content
    yield { type: "text", content }
  }
  if (Array.isArray(message.tool_calls)) {
    for (const tc of message.tool_calls) {
      const name = tc?.function?.name
      if (!name) continue
      let args: Record<string, unknown> = {}
      try {
        args = typeof tc.function.arguments === "string" ? JSON.parse(tc.function.arguments) : (tc.function.arguments ?? {})
      } catch { /* empty args */ }
      stats.emittedToolCalls = true
      yield { type: "tool-call", toolName: name, toolCallId: tc.id || `call_fb_${Date.now()}`, args }
    }
  }
  const usage = data?.usage ?? {}
  stats.inputTokens = usage.prompt_tokens ?? 0
  stats.outputTokens = usage.completion_tokens ?? 0
  stats.cachedInputTokens = Math.min(stats.inputTokens, usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0)
  return stats
}

/**
 * In-process ChatTransport for Supercode-managed providers. Metering
 * (plan gate → credit reservation → settle) wraps the upstream fetch via
 * `createInferenceFetch`, identical to the CLI `/api/ai/chat` path.
 */
export function createManagedChatTransport(userId: string): ChatTransport {
  return (async function* ({ messages, provider, model, tools, signal }) {
    const config = MANAGED_PROVIDERS[provider]
    if (!config) {
      yield { type: "error", message: `No in-process transport for provider ${provider}` }
      return
    }
    const apiKey = process.env[config.envKey]
    if (!apiKey) {
      yield { type: "error", message: `${provider} is not configured on this server (${config.envKey} missing)` }
      return
    }
    const resolvedModel = model || config.defaultModel
    if (config.allowlist && !config.allowlist.has(resolvedModel)) {
      yield { type: "error", message: `Bring your own API key to use ${resolvedModel}` }
      return
    }

    const started = Date.now()
    const meteredFetch = createInferenceFetch({
      userId,
      provider,
      model: resolvedModel,
      signal,
      maxOutputTokens: getModelMaxTokens,
    })

    const dispatch = async (stream: boolean) => {
      const { body } = buildChatBody({ messages, model: resolvedModel, tools, provider: config, stream })
      const payload = stream ? body : { ...body, stream: false }
      if (!stream) delete payload.stream_options
      return meteredFetch(config.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.any([AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), ...(signal ? [signal] : [])]),
      })
    }

    const runStream = async function* (stream: boolean): AsyncGenerator<HarnessStreamEvent, StreamStats | null> {
      let response: Response
      try {
        response = await dispatch(stream)
      } catch (error) {
        yield { type: "error", message: error instanceof Error ? error.message : "Upstream request failed" }
        yield { type: "finish", reason: "error" }
        return null
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => "")
        yield { type: "error", message: `${provider} API ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}` }
        yield { type: "finish", reason: "error" }
        return null
      }
      if (stream) return yield* parseChatSse(response, signal)
      const data = await response.json() as Record<string, any>
      return yield* parseNonStreamCompletion(data)
    }

    yield { type: "status", phase: "upstream", message: `calling ${provider} cloud · ${resolvedModel}` }
    const stats = yield* runStream(true)
    if (!stats) return

    // If streaming didn't include usage data, estimate from content (CLI parity).
    if (!stats.inputTokens && !stats.outputTokens) {
      stats.inputTokens = Math.ceil(JSON.stringify(messages).length / 4)
      stats.outputTokens = Math.ceil(stats.fullContent.length / 4)
    }

    // Non-streaming fallback for providers that occasionally return empty streams.
    if (config.nonStreamFallback && !stats.fullContent.trim() && !stats.emittedToolCalls) {
      yield { type: "status", phase: "fallback", message: `retrying non-stream · ${provider}` }
      try {
        const fb = yield* runStream(false)
        if (fb) {
          stats.emittedToolCalls ||= fb.emittedToolCalls
          if (fb.inputTokens) {
            stats.inputTokens = fb.inputTokens
            stats.outputTokens = fb.outputTokens
            stats.cachedInputTokens = fb.cachedInputTokens
          }
          stats.fullContent ||= fb.fullContent
        }
      } catch { /* keep stream result */ }
      if (!stats.fullContent.trim() && !stats.emittedToolCalls && stats.reasoningContent.trim()) {
        yield { type: "text", content: stats.reasoningContent }
        stats.fullContent = stats.reasoningContent
      }
      if (!stats.fullContent.trim() && !stats.emittedToolCalls) {
        yield { type: "error", message: "Model returned an empty response. Try again or switch models." }
      }
    }

    // Usage analytics mirror the CLI recordUsage path (best-effort).
    void recordUsage({
      provider,
      model: resolvedModel,
      inputTokens: stats.inputTokens,
      outputTokens: stats.outputTokens,
      cachedInputTokens: stats.cachedInputTokens,
      totalTokens: stats.inputTokens + stats.outputTokens,
      costUsd: computeCost(resolvedModel, stats.inputTokens, stats.outputTokens, stats.cachedInputTokens) || null,
      durationMs: Date.now() - started,
      userId,
    }).catch(() => {})

    yield {
      type: "finish",
      reason: stats.emittedToolCalls ? "tool_calls" : "stop",
      usage: {
        inputTokens: stats.inputTokens,
        outputTokens: stats.outputTokens,
        totalTokens: stats.inputTokens + stats.outputTokens,
      },
    }
  }) as ChatTransport
}
