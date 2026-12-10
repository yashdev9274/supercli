import type { ModelMessage, FinishReason, LanguageModelUsage } from "ai"
import { AIService } from "./google-service.ts"
import { MinimaxService } from "./minimax-service.ts"
import { OpenRouterService } from "./openrouter-service.ts"
import { NvidiaService } from "./nvidia-service.ts"
import { ConcentrateService } from "./concentrate-service.ts"
import { MergeDevService } from "./mergedev-service.ts"
import { OrcaRouterService } from "./orcarouter-service.ts"
import { NodecodeService } from "./nodecode-service.ts"
import { NeonService } from "./neon-service.ts"
import { DEFAULT_NODECODE_MODEL, NODECODE_DOCS_URL, getNodecodeApiKey } from "../../config/nodecode.config.ts"
import { ServerProxyService } from "./server-proxy-service.ts"


export type ModelProvider = "supercode" | "google" | "minimax" | "openrouter" | "nvidia" | "concentrateai" | "mergedev" | "orcarouter" | "nodecode" | "neon"

export type ConnectionType = "direct" | "proxy"

export interface AIProvider {
  readonly name: string
  readonly modelName: string
  readonly connectionType: ConnectionType
  readonly model?: any
  sendMessage(
    messages: ModelMessage[],
    onChunk?: (chunk: string) => void,
    tools?: any,
    onToolCall?: any,
    signal?: AbortSignal,
    onReasoning?: (chunk: string) => void,
    onToolResult?: (params: { id?: string; toolName: string; args: unknown; result: string }) => void,
    onStepFinish?: (params: { stepNumber: number; toolCalls: Array<{ toolName: string; args: unknown }>; toolResults: Array<{ toolName: string; args: unknown; result: string }> }) => void,
    onStepBudget?: (maxSteps: number) => void,
  ): Promise<{
    content: string
    finishReason: FinishReason
    usage: LanguageModelUsage
  }>
  generateObject?(schema: any, prompt: string): Promise<{ object: unknown }>
}

export const providerMeta: Record<ModelProvider, { env: string; label: string; defaultModel: string; link?: string }> = {
  neon: { env: "NEON_AI_GATEWAY_TOKEN + NEON_AI_GATEWAY_BASE_URL", label: "Neon AI Gateway", defaultModel: "gpt-5-mini", link: "https://neon.com/docs/ai-gateway/authentication" },
  supercode: { env: "", label: "Supercode Cloud", defaultModel: "deepseek-v4-flash" },
  google: { env: "GOOGLE_BYOK_PROD_KEY / GOOGLE_BYOK_DEV_KEY", label: "Google Gemini", defaultModel: "gemini-2.5-flash", link: "https://aistudio.google.com/apikey" },
  minimax: { env: "MINIMAX_BYOK_PROD_KEY / MINIMAX_BYOK_DEV_KEY", label: "MiniMax", defaultModel: "MiniMax-M2", link: "https://platform.minimax.ai" },
  openrouter: { env: "OPENROUTER_BYOK_PROD_KEY / OPENROUTER_BYOK_DEV_KEY", label: "OpenRouter", defaultModel: "openai/gpt-oss-120b:free", link: "https://openrouter.ai/keys" },
  nvidia: { env: "NVIDIA_BYOK_PROD_KEY / NVIDIA_BYOK_DEV_KEY", label: "NVIDIA NIM", defaultModel: "minimaxai/minimax-m3" },
  concentrateai: { env: "CONCENTRATE_BYOK_PROD_KEY / CONCENTRATE_BYOK_DEV_KEY", label: "ConcentrateAI", defaultModel: "deepseek-v4-flash", link: "https://concentrate.ai" },
  mergedev: { env: "MERGE_DEV_BYOK_PROD_KEY / MERGE_DEV_BYOK_DEV_KEY", label: "Merge Dev Gateway", defaultModel: "anthropic/claude-opus-4-8", link: "https://app.merge.dev" },
  orcarouter: { env: "ORCAROUTER_BYOK_PROD_KEY / ORCAROUTER_BYOK_DEV_KEY", label: "OrcaRouter", defaultModel: "openai/gpt-4o-mini", link: "https://orcarouter.ai" },
  nodecode: { env: "NODECODE_API_KEY", label: "Nodecode", defaultModel: DEFAULT_NODECODE_MODEL, link: NODECODE_DOCS_URL },
}

const providerConfigs: Record<ModelProvider, () => string> = {
  neon: () => process.env.NEON_AI_GATEWAY_TOKEN || "",
  supercode: () => "",
  google: () => process.env.GOOGLE_BYOK_PROD_KEY || process.env.GOOGLE_BYOK_DEV_KEY || "",
  minimax: () => process.env.MINIMAX_BYOK_PROD_KEY || process.env.MINIMAX_BYOK_DEV_KEY || "",
  openrouter: () => process.env.OPENROUTER_BYOK_PROD_KEY || process.env.OPENROUTER_BYOK_DEV_KEY || "",
  nvidia: () => process.env.NVIDIA_BYOK_PROD_KEY || process.env.NVIDIA_BYOK_DEV_KEY || "",
  concentrateai: () => process.env.CONCENTRATE_BYOK_PROD_KEY || process.env.CONCENTRATE_BYOK_DEV_KEY || "",
  mergedev: () => process.env.MERGE_DEV_BYOK_PROD_KEY || process.env.MERGE_DEV_BYOK_DEV_KEY || "",
  orcarouter: () => process.env.ORCAROUTER_BYOK_PROD_KEY || process.env.ORCAROUTER_BYOK_DEV_KEY || "",
  nodecode: () => getNodecodeApiKey(),
}

export function createProvider(provider: ModelProvider, model?: string): AIProvider {
  const meta = providerMeta[provider]

  // Only supercode cloud models are allowed through the proxy without an API key.
  // All other providers require the user to connect their own key first.
  if (!providerConfigs[provider]()) {
    if (provider === "supercode") {
      // Cloud models run through ConcentrateAI with the server's own API key.
      // Send "concentrateai" as the provider so the server's existing handler
      // picks it up — it falls back to CONCENTRATEAI_API_KEY when no forwarded
      // key is provided.
      const svc = new ServerProxyService("concentrateai", model || meta.defaultModel)
      return {
        name: provider,
        modelName: model || meta.defaultModel,
        connectionType: "proxy",
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish, onStepBudget) => {
          onStepBudget?.(8)
          return svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish)
        },
        generateObject: (schema, prompt) => svc.generateObject(schema, prompt),
      }
    }
    if (provider === "orcarouter") {
      // Fall back to Supercode Cloud proxy when no BYOK key is configured.
      // The server uses its own ORCAROUTER_API_KEY to handle the request.
      const svc = new ServerProxyService("orcarouter", model || meta.defaultModel)
      return {
        name: provider,
        modelName: model || meta.defaultModel,
        connectionType: "proxy",
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish),
        generateObject: (schema, prompt) => svc.generateObject(schema, prompt),
      }
    }
    if (provider === "openrouter") {
      // Fall back to server proxy when no BYOK key is configured.
      // The server uses its own OPENROUTER_API_KEY to handle the request.
      const svc = new ServerProxyService("openrouter", model || meta.defaultModel)
      return {
        name: provider,
        modelName: model || meta.defaultModel,
        connectionType: "proxy",
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish),
        generateObject: (schema, prompt) => svc.generateObject(schema, prompt),
      }
    }
    throw new Error(
      `No API key configured for ${meta.label}. ` +
      `Run \`/connect\` and select "${meta.label}" to save your key, ` +
      `then select this model again.`
    )
  }

  switch (provider) {
    case "neon": {
      const svc = new NeonService(model)
      return {
        name: "neon",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: svc.sendMessage,
        generateObject: (schema, prompt) => svc.generateObject(schema, prompt),
      }
    }
    case "google": {
      const svc = new AIService(model)
      return {
        name: "google",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult),
      }
    }
    case "openrouter": {
      const svc = new OpenRouterService(model)
      return {
        name: "openrouter",
        modelName: svc.modelName,
        connectionType: "direct",
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult),
      }
    }
    case "nvidia": {
      const svc = new NvidiaService(model)
      return {
        name: "nvidia",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish),
      }
    }
    case "concentrateai": {
      const svc = new ConcentrateService(model)
      return {
        name: "concentrateai",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish, onStepBudget) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish, onStepBudget),
      }
    }
    case "mergedev": {
      const svc = new MergeDevService(model)
      return {
        name: "mergedev",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish),
      }
    }
    case "orcarouter": {
      const svc = new OrcaRouterService(model)
      return {
        name: "orcarouter",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: (messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish) =>
          svc.sendMessage(messages, onChunk, tools, onToolCall, signal, onReasoning, onToolResult, onStepFinish),
      }
    }
    case "nodecode": {
      const svc = new NodecodeService(model)
      return {
        name: "nodecode",
        modelName: svc.modelName,
        connectionType: "direct",
        model: svc.model,
        sendMessage: svc.sendMessage,
        generateObject: (schema, prompt) => svc.generateObject(schema, prompt),
      }
    }
    default: {
      throw new Error(`Provider "${provider}" is paused or unavailable`)
    }
  }
}
