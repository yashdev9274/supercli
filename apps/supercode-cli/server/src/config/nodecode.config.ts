export const DEFAULT_NODECODE_BASE_URL = "https://api.nodecode.ai/v1"
export const DEFAULT_NODECODE_MODEL = "nodecode-cyber-v1"
export const NODECODE_DOCS_URL = "https://nodecode.ai/docs/cyber"

export function normalizeNodecodeBaseURL(value: string): string {
  const message =
    "NODECODE_BASE_URL must be a valid HTTPS URL without credentials, query, or fragment (default: https://api.nodecode.ai/v1)."
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error(message)
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error(message)
  }
  const cleanPath = url.pathname.replace(/\/+$/, "")
  return cleanPath ? `${url.origin}${cleanPath}` : url.origin
}

export function getNodecodeApiKey(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.NODECODE_BYOK_PROD_KEY?.trim() ||
    env.NODECODE_BYOK_DEV_KEY?.trim() ||
    env.NODECODE_API_KEY?.trim() ||
    ""
  )
}

export const nodecodeConfig = {
  get apiKey() {
    return getNodecodeApiKey()
  },
  get model() {
    return process.env.NODECODE_MODEL?.trim() || DEFAULT_NODECODE_MODEL
  },
  get baseUrl() {
    const raw = process.env.NODECODE_BASE_URL?.trim()
    return raw ? normalizeNodecodeBaseURL(raw) : DEFAULT_NODECODE_BASE_URL
  },
  get maxTokens() {
    const parsed = Number(process.env.NODECODE_MAX_TOKENS)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 16384
  },
}
