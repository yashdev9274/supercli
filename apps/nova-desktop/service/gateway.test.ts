import { describe, expect, test } from "bun:test"
import { createGateway, equalSecret, allowedApiPath, type GatewayDependencies } from "./gateway"

const secret = "a".repeat(43)
const origin = "http://127.0.0.1:47831"
function setup(overrides: Partial<GatewayDependencies> = {}) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const deps: GatewayDependencies = {
    secret, origin, assets: import.meta.dir,
    browserLogin: async state => `http://nova.localhost:3003/desktop/start?state=${state}`,
    restore: { cookies: [["web_session", "private-cookie"]] },
    auth: { status: () => ({}), signOut: async () => ({}) },
    workspace: async () => Response.json({ projects: [] }),
    folders: { list: async () => [], read: async () => new Response("file"), write: async () => {} },
    grant: async () => ({ id: "grant" }),
    fetcher: (async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.endsWith("/api/auth/get-session")) return Response.json({ session: { id: "session" }, user: { id: "user" } }, { headers: { "Set-Cookie": "web_session=private-cookie; Secure; HttpOnly" } })
      return Response.json({ sessions: [] }, { headers: { "Set-Cookie": "web_session=next-cookie; HttpOnly" } })
    }) as typeof fetch,
    ...overrides,
  }
  const gateway = createGateway(deps)
  const handler = async (request: Request) => (await gateway(request))!
  const request = (path: string, options: RequestInit = {}) => handler(new Request(`${origin}${path}`, { ...options, headers: { Host: "127.0.0.1:47831", Cookie: `nova_desktop=${secret}`, ...options.headers } }))
  return { request, handler, calls }
}
describe("desktop capability boundary", () => {
  test("local computer setup is capability protected and returns metadata without hosted requests", async () => {
    const metadata = { deviceId: "this-mac", displayName: "My Mac", state: "disabled", permissions: { accessibility: false, screenRecording: true }, error: null }
    const { request, handler, calls } = setup({ computerSetup: async () => metadata })
    expect((await handler(new Request(`${origin}/desktop/computer/setup`, { headers: { Host: "127.0.0.1:47831" } }))).status).toBe(401)
    expect(await (await request("/desktop/computer/setup")).json()).toEqual(metadata)
    expect(calls).toHaveLength(0)
  })
  test("direct local agent turns require the desktop capability and preserve cancellation", async () => {
    let calls = 0
    const { request, handler } = setup({ localAgentTurn: async (input, signal) => {
      calls++
      expect(input).toEqual({ provider: "cursor-agent", content: "hello" })
      expect(signal).toBeInstanceOf(AbortSignal)
      return new Response('{"type":"finish","reason":"completed"}\n', { headers: { "Content-Type": "application/x-ndjson" } })
    } })
    const options = { method: "POST", body: JSON.stringify({ provider: "cursor-agent", content: "hello" }) }
    expect((await handler(new Request(`${origin}/desktop/agent-turn`, { ...options, headers: { Host: "127.0.0.1:47831" } }))).status).toBe(401)
    expect(calls).toBe(0)
    expect((await request("/desktop/agent-turn", options)).headers.get("content-type")).toBe("application/x-ndjson")
    expect(calls).toBe(1)
  })
  test("terminal launches are capability protected and reach the desktop service", async () => {
    let calls = 0
    const { request, handler } = setup({ terminal: async input => {
      calls++
      expect(input).toEqual({ workspaceId: "ws-1" })
      return { ok: true, path: "/tmp/project", app: "Terminal" }
    } })
    const options = { method: "POST", body: JSON.stringify({ workspaceId: "ws-1" }) }
    expect((await handler(new Request(`${origin}/desktop/terminal`, { ...options, headers: { Host: "127.0.0.1:47831" } }))).status).toBe(401)
    expect(calls).toBe(0)
    const response = await request("/desktop/terminal", options)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, path: "/tmp/project", app: "Terminal" })
    expect(calls).toBe(1)
  })
  test("local discovery returns JSON and unknown desktop endpoints never serve the SPA", async () => {
    const { request } = setup()
    const agents = await request("/desktop/local-agents")
    expect(agents.headers.get("content-type")).toContain("application/json")
    expect(Array.isArray((await agents.json()).agents)).toBe(true)
    const missing = await request("/desktop/unknown-local-route")
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: "Not found" })
  })
  test("checks host, cookie, origin and fetch metadata", async () => {
    const { request, handler, calls } = setup()
    for (const headers of ([{ Host: "attacker.test" }, { Cookie: "" }, { Origin: "https://evil.test" }, { "Sec-Fetch-Site": "same-site" }] as Record<string, string>[])) expect((await request("/api/nova/sessions", { headers })).status).toBeGreaterThanOrEqual(401)
    expect((await handler(new Request(`${origin}/api/nova/sessions`, { headers: { Host: "127.0.0.1:47831" } }))).status).toBe(401)
    expect(calls.length).toBe(0)
    expect((await request("/native/credential")).status).toBe(403)
  })
  test("bootstrap capability becomes HttpOnly cookie and leaves URL", async () => {
    const { handler } = setup()
    const result = await handler(new Request(`${origin}/bootstrap?key=${secret}`, { headers: { Host: "127.0.0.1:47831" } }))
    expect(result.status).toBe(303)
    expect(result.headers.get("location")).toBe("/app")
    expect(result.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict")
  })
  test("keeps upstream credentials and cookies out of webview responses", async () => {
    const { request, calls } = setup()
    const response = await request("/api/nova/sessions?parentSessionId=abc")
    expect(response.status).toBe(200)
    expect(response.headers.get("set-cookie")).toBeNull()
    expect(calls[0]!.url).toEndWith("/api/nova/sessions?parentSessionId=abc")
    expect(calls[0]!.init!.headers).toMatchObject({ Cookie: "web_session=private-cookie" })
    expect(await response.text()).not.toContain("private")
  })
  test("bot setup forwards authenticated JSON actions through the Nova API boundary", async () => {
    const forwarded: string[] = []
    const { request } = setup({ fetcher: (async (url: string, init?: RequestInit) => {
      forwarded.push(url)
      expect(init?.method).toBe("POST")
      expect(init?.headers).toMatchObject({ Cookie: "web_session=private-cookie" })
      return url.endsWith("/authorize")
        ? Response.json({ redirectUrl: "https://linear.app/oauth/authorize?state=signed" })
        : Response.json({ error: "Bot accounts are not configured" }, { status: 503 })
    }) as typeof fetch })
    const install = await request("/api/nova/connectors/linear/authorize", { method: "POST" })
    expect(install.status).toBe(200)
    expect((await install.json()).redirectUrl).toStartWith("https://linear.app/")
    const connect = await request("/api/nova/connectors/linear/connect", { method: "POST" })
    expect(connect.status).toBe(503)
    expect((await connect.json()).error).toBe("Bot accounts are not configured")
    expect(forwarded).toEqual([
      "https://nova.supercodeai.tech/api/nova/connectors/linear/authorize",
      "https://nova.supercodeai.tech/api/nova/connectors/linear/connect",
    ])
  })
  test("restricts hosted paths and does not forward arbitrary native endpoints", async () => {
    const { request, calls } = setup()
    expect((await request("/api/auth/anything")).status).toBe(404)
    expect((await request("/native/grant", { method: "POST", body: "{}" })).status).toBe(403)
    expect(calls).toHaveLength(0)
    expect(allowedApiPath("/api/nova/%2fadmin")).toBe(false)
    expect(equalSecret("", secret)).toBe(false)
  })
  test("logout invalidates cached web session", async () => {
    const { request, calls } = setup()
    await request("/desktop/session")
    await request("/desktop/logout", { method: "POST" })
    await request("/desktop/session")
    expect(calls.filter(c => c.url.endsWith("/api/auth/get-session"))).toHaveLength(1)
  })
  test("streams bytes before completion and preserves abort signal", async () => {
    let enqueue: ReadableStreamDefaultController<Uint8Array> | undefined
    let upstreamSignal: AbortSignal | null | undefined
    const { request } = setup({ fetcher: (async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/auth/get-session")) return Response.json({ session: { id: "session" }, user: { id: "user" } }, { headers: { "Set-Cookie": "session=value" } })
      upstreamSignal = init?.signal
      return new Response(new ReadableStream({ start(controller) { enqueue = controller; controller.enqueue(new TextEncoder().encode("data: first\n\n")) } }), { headers: { "Content-Type": "text/event-stream" } })
    }) as typeof fetch })
    const abort = new AbortController()
    const response = await request("/api/nova/sessions/a/turn", { method: "POST", body: "{}", signal: abort.signal })
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: first\n\n")
    abort.abort()
    expect(upstreamSignal?.aborted).toBe(true)
    enqueue!.close()
    reader.releaseLock()
  })
  test("web GitHub login callback is state-bound, single-use and reuses Nova Web cookies", async () => {
    const { request, calls } = setup({ restore: undefined, fetcher: (async (url: string) => {
      calls.push({ url })
      if (url.includes("/api/auth/cli/callback")) return new Response(null, { status: 307, headers: { "Set-Cookie": "web_session=web-cookie; HttpOnly" } })
      return Response.json({ user: { id: "web-user" }, session: { id: "web-session" } })
    }) as typeof fetch })
    const started = await (await request("/desktop/auth/start", { method: "POST" })).json()
    const login = new URL(started.url)
    expect(login.origin).toBe("http://nova.localhost:3003")
    expect(login.pathname).toBe("/desktop/start")
    const state = login.searchParams.get("state")
    const callback = `/desktop/auth/callback?state=${state}&token=one-time-token`
    expect((await request("/desktop/auth/callback?state=wrong&token=one-time-token")).status).toBe(403)
    expect((await request(callback)).status).toBe(200)
    expect(calls.some(call => call.url.includes("https://nova.supercodeai.tech/api/auth/cli/callback?token=one-time-token"))).toBe(true)
    expect((await request(callback)).status).toBe(403)
    expect(await (await request("/desktop/session")).json()).toEqual({ user: { id: "web-user" } })
  })

  test("starting sign-in uses the local return bridge without a new hosted endpoint", async () => {
    const { request, calls } = setup()
    const response = await request("/desktop/auth/start", { method: "POST" })
    expect(response.status).toBe(200)
    expect((await response.json()).url).toStartWith("http://nova.localhost:3003/desktop/start?state=")
    expect(calls).toHaveLength(0)
  })

})
