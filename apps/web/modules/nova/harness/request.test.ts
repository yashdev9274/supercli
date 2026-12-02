import { expect, test } from "bun:test"

import { terminalHarnessUrl } from "./client"
import { fetchHarness } from "./request"

test("unreachable harness errors identify the required service and configuration without leaking transport details", async () => {
  const fetcher = (async () => { throw new TypeError("fetch failed: private upstream details") }) as unknown as typeof fetch
  let failure: unknown
  try { await fetchHarness("/api/composio/tools", { method: "POST", headers: { Authorization: "Bearer private-token" } }, fetcher) }
  catch (error) { failure = error }
  expect(failure).toBeInstanceOf(Error)
  const message = (failure as Error).message
  expect(message).toContain(new URL(terminalHarnessUrl()).origin)
  expect(message).toContain("SUPERCODE_TERMINAL_API_URL")
  expect(message).toContain("Codex agent turns")
  expect(message).not.toContain("private-token")
  expect(message).not.toContain("private upstream")
})

test("cancellation remains cancellation instead of becoming a connection failure", async () => {
  const controller = new AbortController()
  const reason = new Error("Turn cancelled")
  controller.abort(reason)
  const fetcher = (async () => { throw new TypeError("fetch failed") }) as unknown as typeof fetch
  await expect(fetchHarness("/api/nova/harness/turn", { signal: controller.signal }, fetcher)).rejects.toBe(reason)
})

test("HTTP authorization failures are preserved for the caller to handle", async () => {
  const response = Response.json({ error: "Unauthorized" }, { status: 401 })
  const fetcher = (async (url: string | URL | Request) => {
    expect(String(url)).toBe(`${terminalHarnessUrl()}/api/composio/tools`)
    return response
  }) as typeof fetch
  expect(await fetchHarness("/api/composio/tools", { method: "POST" }, fetcher)).toBe(response)
})
