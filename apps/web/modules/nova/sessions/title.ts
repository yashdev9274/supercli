import { generateText } from "ai"

import { chatModel, gatewayProviderChain, providerSupportsModel } from "@/lib/gateway"

const TITLE_MODELS = [
  "openai/gpt-5.4-nano",
  "google/gemini-2.5-flash-lite",
  "openai/gpt-4.1-mini",
] as const

const MAX_TITLE_LENGTH = 80

function cleanTitle(text: string): string | null {
  const title = text
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .split("\n")[0]
    ?.trim()
  if (!title) return null
  return title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : title
}

/** Generates a short display title for a thread from its opening message. */
export async function generateThreadTitle(sourceText: string): Promise<string> {
  const source = sourceText.trim().slice(0, 4_000)
  if (!source) throw new Error("Nothing to title yet")
  const prompt = [
    "Write a short title for this conversation thread.",
    "Rules: at most 8 words, no quotes, no trailing punctuation, no markdown. Reply with the title only.",
    "",
    source,
  ].join("\n")
  const errors: string[] = []
  for (const modelId of TITLE_MODELS) {
    for (const provider of gatewayProviderChain(modelId).filter((entry) => providerSupportsModel(entry, modelId))) {
      try {
        const result = await generateText({
          model: chatModel(modelId, provider),
          prompt,
          maxOutputTokens: 32,
          maxRetries: 0,
        })
        const title = cleanTitle(result.text)
        if (title) return title
      } catch (error) {
        errors.push(`${provider}:${modelId}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  throw new Error(`Could not generate a title: ${errors.join(" | ")}`)
}
