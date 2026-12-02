import { terminalHarnessUrl } from "./client"

/** Keep transport failures actionable without exposing headers or credentials. */
export async function fetchHarness(
  path: string,
  init: RequestInit,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const base = terminalHarnessUrl()
  try {
    return await fetcher(`${base}${path}`, init)
  } catch (cause) {
    init.signal?.throwIfAborted()
    const origin = new URL(base).origin
    throw Object.assign(new Error(
      `Nova could not reach the CLI harness at ${origin}. Start the terminal server at this address or set SUPERCODE_TERMINAL_API_URL to its running URL. Codex agent turns also require this service.`,
      { cause },
    ), { statusCode: 502 })
  }
}
