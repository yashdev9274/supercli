import { readResponsesSSE } from "./sse"
import { ResponsesAccumulator, type CompletedResponse, type ResponseItem } from "./responses"
import type { ChatTransport } from "./contracts"
import { codexAccountId, createCodexCredentials, type CodexCredentialContext } from "./credentials"
import { parseCodexModels, validateCodexSelection, type CodexModel } from "./models"
import { boundedJson, CodexError, refreshCodexTokens } from "./provider"
import { inferenceDeadline } from "./deadline"

const BASE = "https://chatgpt.com/backend-api/codex"
// The upstream catalog is client-version scoped. Keep this aligned with the
// supported Codex release; an outdated version can receive an empty catalog.
const CLIENT_VERSION = "0.164.0"
// The /models catalog is fetched on every turn before streaming starts. It is
// account-scoped and changes rarely, so cache it per credential version — a
// reconnect rotates the version and naturally invalidates the entry.
const CATALOG_TTL_MS = 10 * 60_000
const catalogCache = new Map<string, { at: number; models: CodexModel[] }>()

export type NativeCodexInput = {
  items: ResponseItem[]
  instructions: string
  tools?: import("./contracts").HarnessChatTool[]
  /** The caller must enforce tool permissions and execution ordering. */
  parallelToolCalls?: boolean
  toolChoice?: "auto" | "none" | "required" | { type: "function"; name: string }
  signal?: AbortSignal
}
export type NativeCodexTransport = (input: NativeCodexInput) => AsyncGenerator<import("./contracts").HarnessStreamEvent, CompletedResponse>

export function createCodexRuntime(context: CodexCredentialContext, fetcher: typeof fetch = fetch) {
  const credentials = createCodexCredentials(context, (tokens) => refreshCodexTokens(tokens, fetcher))
  async function request(path: "/models" | "/responses", body: unknown, signal: AbortSignal): Promise<Response> {
    let credential = await credentials.read(signal)
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted()
      const account = codexAccountId(credential.tokens)
      let response: Response
      try {
        response = await fetcher(`${BASE}${path}${path === "/models" ? `?client_version=${CLIENT_VERSION}` : ""}`, {
          method: body ? "POST" : "GET",
          headers: {
            Authorization: `Bearer ${credential.tokens.access_token}`,
            Accept: body ? "text/event-stream" : "application/json",
            "Content-Type": "application/json",
            originator: "codex_cli_rs",
            "User-Agent": `codex_cli_rs/${CLIENT_VERSION} (Nova Web)`,
            ...(account ? { "ChatGPT-Account-Id": account } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          redirect: "error", cache: "no-store", signal,
        })
      } catch {
        signal.throwIfAborted()
        throw new CodexError("Could not contact Codex. Please retry.")
      }
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel()
        credential = await credentials.rotate(credential, signal)
        continue
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw new CodexError(response.status === 401 ? "Reconnect Codex in Settings → Models."
          : response.status === 429 ? "Codex usage limit reached. Check your ChatGPT plan or retry later."
            : response.status === 403 ? "Your Codex account cannot access this request. Check your ChatGPT workspace."
              : `Codex returned HTTP ${response.status}. Refresh the model list or retry.`, response.status === 401 ? 401 : response.status === 429 ? 429 : 502)
      }
      return response
    }
    throw new CodexError("Reconnect Codex in Settings → Models.", 401)
  }
  async function catalog(signal?: AbortSignal) {
    // Tests inject a custom fetcher; only the production fetch path shares the
    // cross-request cache.
    const cacheKey = fetcher === fetch
      ? `${context.owner.organizationId}:${context.owner.userId}:${context.owner.membershipId}:${(await credentials.read(signal)).version}`
      : null
    if (cacheKey) {
      const hit = catalogCache.get(cacheKey)
      if (hit && Date.now() - hit.at < CATALOG_TTL_MS) return hit.models
    }
    const deadline = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20_000)])
    const response = await request("/models", undefined, deadline)
    try {
      const models = parseCodexModels(await boundedJson(response, 2_097_152))
      if (cacheKey) {
        if (catalogCache.size > 1_000) catalogCache.clear()
        catalogCache.set(cacheKey, { at: Date.now(), models })
      }
      return models
    } catch { throw new CodexError("Codex returned an invalid model catalog. Please retry.") }
  }
  async function prepareNative(model: string | undefined, effort?: string, signal?: AbortSignal): Promise<NativeCodexTransport> {
    let entry
    try { entry = validateCodexSelection(await catalog(signal), model, effort) }
    catch (error) {
      if (error instanceof CodexError) throw error
      throw new CodexError(error instanceof Error ? error.message : "Invalid Codex selection", 400)
    }
    const selectedEffort = effort ?? (entry.efforts.includes("low") ? "low" : entry.defaultEffort)
    return async function* (input) {
      const budget = inferenceDeadline(input.signal)
      const deadline = budget.signal
      try {
      const tools = input.tools?.map(({ function: tool }) => ({ type: "function", ...tool, strict: false })) ?? []
      if (tools.some((tool) => !/^[A-Za-z0-9_-]{1,64}$/.test(tool.name))) throw new CodexError("Invalid Codex tool name")
      const body = {
        model: entry.id, store: false, stream: true,
        instructions: input.instructions,
        input: input.items, tools, tool_choice: input.toolChoice ?? "auto", parallel_tool_calls: input.parallelToolCalls ?? false,
        include: ["reasoning.encrypted_content"],
        ...(selectedEffort ? { reasoning: { effort: selectedEffort, summary: "auto" } } : {}),
      }
      const response = await request("/responses", body, deadline)
      budget.activity()
      if (!response.body) throw new CodexError("Codex returned an empty response. Please retry.")
      const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
      let completed: CompletedResponse
      if (mediaType === "application/json" || mediaType?.endsWith("+json")) {
        // Some upstream routes return a completed Responses object instead of SSE.
        // Use the same completion validator; never forward raw provider errors.
        const accumulator = new ResponsesAccumulator()
        let events
        try {
          const value = await boundedJson(response, 16_777_216)
          if (!value || typeof value !== "object") throw new Error("Invalid response")
          const event = "type" in value ? value : { type: "response.completed", response: value }
          events = accumulator.accept(event)
          completed = accumulator.completed()
        } catch {
          throw new CodexError("Codex returned an invalid or unsuccessful response. Retry or reconnect your account.")
        }
        for (const item of completed.output) {
          if (item.type !== "message" || !Array.isArray(item.content)) continue
          for (const part of item.content) {
            if (part && part.type === "output_text" && typeof part.text === "string") yield { type: "text", content: part.text }
          }
        }
        for (const event of events) yield event
        return completed
      }
      return yield* readResponsesSSE(response.body, deadline, budget.activity)
      } finally { budget.dispose() }
    }
  }
  async function prepare(model: string | undefined, effort?: string, signal?: AbortSignal): Promise<ChatTransport> {
    const infer = await prepareNative(model, effort, signal)
    // Private per-turn state: preserve complete native reasoning and function-call items.
    let items: ResponseItem[] = []
    let completed: CompletedResponse | undefined
    let consumed = 0
    let round = 0
    const transport: ChatTransport = async function* (input) {
      if (!completed) {
        items = input.messages.filter((message) => message.role !== "system").map((message) => {
          if (message.role === "tool" || message.tool_calls) throw new CodexError("Invalid Codex conversation")
          if (typeof message.content === "string") return { role: message.role, content: message.content }
          if (message.role !== "user") throw new CodexError("Images are only supported in user messages")
          return { role: "user", content: message.content.map((part) => {
            if (part.type === "text") return { type: "input_text", text: part.text }
            const url = part.type === "image" ? part.image : part.image_url.url
            if (!/^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(url)) throw new CodexError("Unsupported screen image")
            return { type: "input_image", image_url: url }
          }) }
        })
      } else {
        const results = input.messages.slice(consumed).filter((message) => message.role === "tool")
        if (results.length !== completed.calls.length || completed.calls.some((call) => !results.some((result) => result.tool_call_id === `${round - 1}_${call.id}`))) {
          throw new CodexError("Codex tool continuation did not match pending calls")
        }
        items = [...items, ...completed.output, ...results.map((result) => ({
          type: "function_call_output", call_id: result.tool_call_id!.slice(String(round - 1).length + 1), output: result.content,
        }))]
      }
      consumed = input.messages.length
      const stream = infer({
        items,
        instructions: input.messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n"),
        tools: input.tools,
        parallelToolCalls: true,
        signal: input.signal,
      })
      try {
      while (true) {
        const next = await stream.next()
        if (next.done) { completed = next.value; break }
        yield next.value
      }
      round++
      } finally { await stream.return({ output: [], calls: [] }) }
    }
    transport.checkpoint = () => ({ items, completed, consumed, round })
    transport.restore = (state) => {
      const saved = state as { items: ResponseItem[]; completed: CompletedResponse; consumed: number; round: number }
      items = saved.items
      completed = saved.completed
      consumed = saved.consumed
      round = saved.round
    }
    return transport
  }
  return { catalog, prepare, prepareNative }
}
