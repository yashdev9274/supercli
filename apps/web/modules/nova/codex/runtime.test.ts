import { expect, test } from "bun:test"

import type { CodexCredentialContext } from "./credentials"
import { createCodexRuntime } from "./runtime"
import type { CodexRow } from "./service"
import type { HarnessStreamEvent } from "../harness/client"

function context(): CodexCredentialContext {
  const row: CodexRow = {
    membershipId: "test-membership", state: "connected", version: 1,
    encryptedCredentials: "synthetic", encryptedAttempt: null, attemptId: null,
    sessionHash: null, intervalSeconds: 5, expiresAt: null, nextPollAt: null,
    lastStartedAt: null, connectedAt: new Date(0),
  }
  return {
    owner: { membershipId: row.membershipId, organizationId: "test-org", userId: "test-user", sessionId: "test-session" },
    store: { get: async () => row, compareAndSwap: async () => { throw new Error("Unexpected credential mutation") } },
    vault: () => ({
      seal: () => { throw new Error("Unexpected credential mutation") },
      open: () => ({ access_token: "synthetic-access", refresh_token: "synthetic-refresh", id_token: "synthetic-id" }),
    }),
  }
}

test("catalog uses the supported client version in query and user agent", async () => {
  const fetcher = (async (input, init) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers)
    expect(url.origin).toBe("https://chatgpt.com")
    expect(url.pathname).toBe("/backend-api/codex/models")
    expect(url.searchParams.get("client_version")).toBe("0.164.0")
    expect(headers.get("User-Agent")).toBe("codex_cli_rs/0.164.0 (Nova Web)")
    expect(init?.cache).toBe("no-store")
    expect(init?.redirect).toBe("error")
    return Response.json({ models: [{ slug: "account-model", display_name: "Account Model", visibility: "list" }] })
  }) as typeof fetch
  expect((await createCodexRuntime(context(), fetcher).catalog()).map((model) => model.id)).toEqual(["account-model"])
})

test("catalog reports malformed upstream data as an error", async () => {
  const fetcher = (async () => Response.json({ unexpected: [] })) as unknown as typeof fetch
  await expect(createCodexRuntime(context(), fetcher).catalog()).rejects.toThrow("invalid model catalog")
})

test("Codex defaults to low reasoning when supported and preserves an explicit high selection", async () => {
  for (const effort of [undefined, "high"]) {
    let selected: string | undefined
    const fetcher = (async (url, init) => {
      if (String(url).includes("/models?")) return Response.json({ models: [{ slug: "account-model", display_name: "Account Model", default_reasoning_effort: "high", supported_reasoning_efforts: [{ effort: "low" }, { effort: "high" }] }] })
      selected = JSON.parse(String(init?.body)).reasoning?.effort
      return Response.json({ status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Hello" }] }] })
    }) as typeof fetch
    const transport = await createCodexRuntime(context(), fetcher).prepare("account-model", effort)
    for await (const event of transport({ token: "fixture", provider: "codex", model: "account-model", messages: [{ role: "user", content: "Hello" }] })) void event
    expect(selected).toBe(effort ?? "low")
  }
})

const completion = { status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Hello" }] }] }

async function runResponse(response: Response): Promise<HarnessStreamEvent[]> {
  const fetcher = (async (url, init) => {
    if (String(url).includes("/models?")) return Response.json({ models: [{ slug: "account-model", display_name: "Account Model", visibility: "list" }] })
    expect(new Headers(init?.headers).get("Accept")).toBe("text/event-stream")
    expect(JSON.parse(String(init?.body)).stream).toBe(true)
    return response
  }) as typeof fetch
  const transport = await createCodexRuntime(context(), fetcher).prepare("account-model")
  const events: HarnessStreamEvent[] = []
  for await (const event of transport({ token: "synthetic", provider: "codex", model: "account-model", messages: [{ role: "user", content: "Hi" }] })) events.push(event)
  return events
}

for (const contentType of [null, "application/octet-stream", "Text/Event-Stream; charset=utf-8", "text/event-stream"]) {
  test(`reads a valid SSE body with content type ${contentType}`, async () => {
    const body = `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "Hello" })}\n\ndata: ${JSON.stringify({ type: "response.completed", response: completion })}\n\n`
    const response = new Response(new TextEncoder().encode(body), { headers: contentType ? { "Content-Type": contentType } : {} })
    expect(await runResponse(response)).toEqual([{ type: "text", content: "Hello" }, { type: "finish", reason: "stop" }])
  })
}

test("accepts a validated JSON completion", async () => {
  expect(await runResponse(Response.json(completion))).toEqual([{ type: "text", content: "Hello" }, { type: "finish", reason: "stop" }])
})

test("forwards screen images as Codex input images", async () => {
  const fetcher = (async (url, init) => {
    if (String(url).includes("/models?")) return Response.json({ models: [{ slug: "account-model", display_name: "Account Model", visibility: "list" }] })
    const body = JSON.parse(String(init?.body))
    expect(body.input).toEqual([{ role: "user", content: [
      { type: "input_text", text: "What is this?" },
      { type: "input_image", image_url: "data:image/jpeg;base64,aGVsbG8=" },
    ] }])
    return Response.json(completion)
  }) as typeof fetch
  const transport = await createCodexRuntime(context(), fetcher).prepare("account-model")
  const events = []
  for await (const event of transport({ token: "synthetic", provider: "codex", model: "account-model", messages: [{ role: "user", content: [
    { type: "text", text: "What is this?" }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,aGVsbG8=" } },
  ] }] })) events.push(event)
  expect(events.some((event) => event.type === "text")).toBe(true)
})

test("rejects HTML, truncated SSE, empty bodies and JSON errors without exposing their contents", async () => {
  for (const response of [
    new Response("<html>private upstream details</html>", { headers: { "Content-Type": "text/html" } }),
    new Response("data: {\"type\":\"response.created\"}\n\n"),
    new Response(null, { status: 204 }),
    Response.json({ error: { message: "private upstream details" } }),
    Response.json({ type: "response.failed", response: { error: { message: "private upstream details" } } }),
  ]) {
    let failure: unknown
    try { await runResponse(response) } catch (error) { failure = error }
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).not.toContain("private upstream details")
  }
})

test("harness Codex batches independent reads and preserves every continuation result", async () => {
  const bodies: any[] = []
  const calls = Array.from({ length: 4 }, (_, i) => ({
    type: "function_call", id: `item-${i}`, call_id: `call-${i}`, name: "read_file", arguments: JSON.stringify({ path: `file-${i}` }),
  }))
  const fetcher = (async (url, init) => {
    if (String(url).includes("/models?")) return Response.json({ models: [{ slug: "account-model", display_name: "Account Model" }] })
    bodies.push(JSON.parse(String(init?.body)))
    return Response.json(bodies.length === 1 ? { status: "completed", output: calls } : completion)
  }) as typeof fetch
  const transport = await createCodexRuntime(context(), fetcher).prepare("account-model")
  const messages: Parameters<typeof transport>[0]["messages"] = [{ role: "user", content: "Read four files" }]
  const input = { token: "fixture", provider: "codex", model: "account-model", messages }
  const events = []
  for await (const event of transport(input)) events.push(event)
  expect(events.filter(event => event.type === "tool-call")).toHaveLength(4)
  messages.push({ role: "assistant", content: "" })
  for (let i = 0; i < 4; i++) messages.push({ role: "tool", tool_call_id: `0_call-${i}`, content: `evidence-${i}` })
  for await (const event of transport(input)) void event
  expect(bodies).toHaveLength(2)
  expect(bodies.every(body => body.parallel_tool_calls === true)).toBe(true)
  expect(bodies[1].input.filter((item: any) => item.type === "function_call_output")).toEqual(
    calls.map((call, i) => ({ type: "function_call_output", call_id: call.call_id, output: `evidence-${i}` })),
  )
})

test("native callers retain serial tool selection unless they opt into batching", async () => {
  const fetcher = (async (url, init) => {
    if (String(url).includes("/models?")) return Response.json({ models: [{ slug: "account-model", display_name: "Account Model" }] })
    expect(JSON.parse(String(init?.body)).parallel_tool_calls).toBe(false)
    return Response.json(completion)
  }) as typeof fetch
  const transport = await createCodexRuntime(context(), fetcher).prepareNative("account-model")
  for await (const event of transport({ items: [{ role: "user", content: "Hi" }], instructions: "" })) void event
})
