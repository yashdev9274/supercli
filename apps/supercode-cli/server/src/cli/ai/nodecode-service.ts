import { generateObject, type FlexibleSchema, type ModelMessage } from "ai"
import {
  NODECODE_DOCS_URL,
  nodecodeConfig,
  normalizeNodecodeBaseURL,
} from "../../config/nodecode.config.ts"
import { OpenAICompatibleAdapter } from "./adapters/openai-compatible.ts"

export interface NodecodeServiceOptions {
  apiKey?: string
  baseURL?: string
  fetch?: typeof fetch
  logErrors?: boolean
}

/**
 * Nodecode - thin wrapper over the shared OpenAI-compatible adapter.
 */
export class NodecodeService {
  private adapter: OpenAICompatibleAdapter
  readonly sendMessage: OpenAICompatibleAdapter["sendMessage"]
  readonly modelName: string

  get model() {
    return this.adapter.model
  }

  constructor(modelName?: string, opts?: NodecodeServiceOptions) {
    const apiKey = opts?.apiKey !== undefined ? opts.apiKey.trim() : nodecodeConfig.apiKey
    const baseURL = opts?.baseURL ? normalizeNodecodeBaseURL(opts.baseURL) : nodecodeConfig.baseUrl

    this.adapter = new OpenAICompatibleAdapter({
      providerId: "nodecode",
      providerLabel: "Nodecode",
      clientName: "nodecode",
      baseURL,
      apiKey,
      modelName: modelName || nodecodeConfig.model,
      missingKeyError:
        "Nodecode is not configured.\n\n  Set NODECODE_API_KEY in your environment:\n" +
        "    export NODECODE_API_KEY=<your-sk-nc-key>\n\n" +
        "  Or run `/connect` and select \"Nodecode\".\n" +
        `  Docs: ${NODECODE_DOCS_URL}`,
      highValueModels: [],
      defaultMaxOutputTokens: nodecodeConfig.maxTokens,
      toolLoop: "execute",
      useFullStream: true,
      streamTimeoutMs: 120_000,
      ...(opts?.fetch ? { fetch: opts.fetch } : {}),
      ...(opts?.logErrors !== undefined ? { logErrors: opts.logErrors } : {}),
    })
    this.modelName = this.adapter.modelName
    this.sendMessage = this.adapter.sendMessage.bind(this.adapter)
  }

  async getMessage(messages: ModelMessage[], tools?: any): Promise<string> {
    return this.adapter.getMessage(messages, tools)
  }

  async generateObject<T>(schema: FlexibleSchema<T>, prompt: string) {
    const result = await generateObject({ model: this.model, schema, prompt })
    return { object: result.object }
  }
}
