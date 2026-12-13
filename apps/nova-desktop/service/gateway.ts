import type { Server } from "bun"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { resolve, sep } from "node:path"
import { discoverLocalAgents } from "../../supercode-cli/server/src/nova/local-agents"
import { readLocalOpenCodeCatalog } from "../../supercode-cli/server/src/nova/local-opencode"

export const DESKTOP_VERSION = 1
export const HOSTED_ORIGIN = "https://nova.supercodeai.tech"
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } })
export function equalSecret(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
export function allowedApiPath(path: string): boolean {
  return path.startsWith("/api/nova/") && !path.includes("\\") && !/%(?:2f|5c|2e)/i.test(path)
}

export type GatewayDependencies = {
  computerSetup?: () => Promise<unknown>
  cursorLogin?: { start: () => Promise<unknown>; status: () => unknown }
  localAgentTurn?: (input: unknown, signal: AbortSignal) => Promise<Response>
  secret: string
  assets: string
  origin: string
  hostedOrigin?: string
  fetcher?: typeof fetch
  restore?: { cookies: Array<[string, string]> }
  onHarnessToken?: (token: string | null) => void
  auth: {
    status: () => unknown
    signOut: () => Promise<unknown>
  }
  workspace: (path: string, input: unknown) => Promise<Response>
  folders: { mkdir?: (id: string, path: string) => Promise<void>; list: (id: string, path: string) => Promise<unknown>; read: (id: string, path: string) => Promise<Response>; write: (id: string, path: string, content: string) => Promise<void> }
  browserLogin: (state: string) => Promise<string>
  startLocalCodex?: (path: string) => Promise<unknown>
  terminal?: (input: unknown) => Promise<unknown>
  terminalBridge?: {
    upgrade: (request: Request, server: Server<unknown>) => boolean
  }
  grant: (path: string) => Promise<unknown>
}

export function createGateway(deps: GatewayDependencies) {
  const fetcher = deps.fetcher ?? fetch
  const hosted = deps.hostedOrigin ?? HOSTED_ORIGIN
  let cookies = new Map<string, string>(deps.restore?.cookies ?? [])
  let pendingLogin: { state: string; expiresAt: number } | null = null
  deps.onHarnessToken?.(cookies.has("nova_harness_token") ? decodeURIComponent(cookies.get("nova_harness_token")!) : null)
  let user: unknown = null
  let generation = 0
  function capture(headers: Headers) {
    for (const cookie of headers.getSetCookie()) {
      const [pair] = cookie.split(";")
      const index = pair!.indexOf("=")
      if (index > 0) cookies.set(pair!.slice(0, index), pair!.slice(index + 1))
    }
  }
  const cookieHeader = () => [...cookies].map(([k, v]) => `${k}=${v}`).join("; ")
  async function session() {
    if (!cookies.size) return json({ user: null }, 401)
    const attempt = generation
    const response = await fetcher(`${hosted}/api/auth/get-session`, {
      headers: { Cookie: cookieHeader() }, redirect: "error", signal: AbortSignal.timeout(20_000),
    })
    if (generation !== attempt) return json({ error: "Account changed" }, 409)
    if (!response.ok) return json({ error: "Nova session could not be verified" }, response.status)
    const value = await response.json()
    if (!value?.user || !value?.session) { cookies.clear(); user = null; deps.onHarnessToken?.(null); return json({ user: null }, 401) }
    capture(response.headers)
    user = value.user
    return json({ user })
  }
  return async (request: Request, server?: Server<unknown>): Promise<Response | undefined> => {
    const url = new URL(request.url)
    if (url.origin !== deps.origin || request.headers.get("host") !== new URL(deps.origin).host) return json({ error: "Invalid host" }, 403)
    if (url.pathname === "/bootstrap" && request.method === "GET" && equalSecret(url.searchParams.get("key") ?? "", deps.secret)) {
      return new Response(null, { status: 303, headers: { Location: "/app", "Set-Cookie": `nova_desktop=${deps.secret}; HttpOnly; SameSite=Strict; Path=/`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } })
    }
    // System-browser callback is public but bound to one expiring, single-use app transaction.
    if (url.pathname === "/desktop/auth/callback" && request.method === "GET") {
      const attempt = pendingLogin
      const token = url.searchParams.get("token")
      if (!attempt || attempt.expiresAt <= Date.now() || !equalSecret(url.searchParams.get("state") ?? "", attempt.state) || !token || !/^[A-Za-z0-9_-]{1,512}$/.test(token)) return json({ error: "Invalid or expired desktop sign-in" }, 403)
      pendingLogin = null
      const loginGeneration = generation
      try {
        // Reuse Nova Web's exact one-time-token callback, signed session and harness cookie.
        const callback = new URL("/api/auth/cli/callback", hosted)
        callback.searchParams.set("token", token)
        callback.searchParams.set("redirect", "/app")
        const response = await fetcher(callback.href, { redirect: "manual", signal: AbortSignal.timeout(20_000) })
        if (generation !== loginGeneration || response.status !== 307 && response.status !== 303 && response.status !== 302) return json({ error: "Nova sign-in failed. Restart sign-in from the app." }, 401)
        capture(response.headers)
        const established = await session()
        if (!established.ok) return established
        deps.onHarnessToken?.(cookies.has("nova_harness_token") ? decodeURIComponent(cookies.get("nova_harness_token")!) : null)
        return new Response("<!doctype html><title>Nova sign-in complete</title><p>Signed in. You can return to Nova and close this tab.</p>", { headers: { "Content-Type": "text/html", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'" } })
      } catch { return json({ error: "Nova authentication unavailable. Restart sign-in from the app." }, 502) }
    }
    const native = equalSecret(request.headers.get("x-nova-native") ?? "", deps.secret) && !request.headers.has("origin")
    const capability = request.headers.get("cookie")?.split(/;\s*/).find(c => c.startsWith("nova_desktop="))?.slice(13) ?? ""
    if (!native && !equalSecret(capability, deps.secret)) return json({ error: "Unauthorized" }, 401)
    const origin = request.headers.get("origin")
    if (origin && origin !== deps.origin) return json({ error: "Invalid origin" }, 403)
    if (["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "")) return json({ error: "Invalid site" }, 403)
    try {
      if (native && url.pathname === "/native/credential" && request.method === "GET") return json({ credential: cookies.size ? { cookies: [...cookies] } : null })
      if (native && url.pathname === "/native/codex" && request.method === "POST" && deps.startLocalCodex) return json(await deps.startLocalCodex((await request.json()).path))
      if (native && url.pathname === "/native/grant" && request.method === "POST") return json(await deps.grant((await request.json()).path))
      if (url.pathname.startsWith("/native/")) return json({ error: "Forbidden" }, 403)
      if (url.pathname === "/desktop/health") return json({ protocolVersion: DESKTOP_VERSION, status: "ready" })
      if (url.pathname === "/desktop/terminal" && request.method === "POST") {
        if (!deps.terminal) return json({ error: "Terminal unavailable" }, 503)
        if (Number(request.headers.get("content-length") ?? 0) > 4096) return json({ error: "Too large" }, 413)
        return json(await deps.terminal(await request.json()))
      }
      if (url.pathname === "/desktop/terminal/session" && request.method === "GET" && deps.terminalBridge && server) {
        if (deps.terminalBridge.upgrade(request, server)) return undefined
        return json({ error: "WebSocket upgrade failed" }, 400)
      }
      if (url.pathname === "/desktop/computer/setup" && request.method === "GET" && deps.computerSetup) return json(await deps.computerSetup())
      if (url.pathname === "/desktop/local-agents" && request.method === "GET") return json({ agents: await discoverLocalAgents() })
      if (url.pathname === "/desktop/cursor-login" && deps.cursorLogin) {
        if (request.method === "POST") return json(await deps.cursorLogin.start())
        if (request.method === "GET") return json(deps.cursorLogin.status())
      }
      if (url.pathname === "/desktop/agent-turn" && request.method === "POST" && deps.localAgentTurn) {
        if (Number(request.headers.get("content-length") ?? 0) > 131072) return json({ error: "Too large" }, 413)
        return deps.localAgentTurn(await request.json(), request.signal)
      }
      if (url.pathname === "/desktop/opencode-catalog" && request.method === "GET") return json(await readLocalOpenCodeCatalog())
      if (url.pathname === "/desktop/session" && request.method === "GET") return user ? json({ user }) : session()
      if (url.pathname === "/desktop/auth/status" && request.method === "GET") return json(deps.auth.status())
      if (url.pathname === "/desktop/auth/start" && request.method === "POST") {
        pendingLogin = { state: randomBytes(32).toString("base64url"), expiresAt: Date.now() + 5 * 60_000 }
        return json({ url: await deps.browserLogin(pendingLogin.state) })
      }
      if (url.pathname === "/desktop/logout" && request.method === "POST") {
        generation++; pendingLogin = null
        const previous = cookieHeader()
        cookies.clear(); user = null; deps.onHarnessToken?.(null)
        await deps.auth.signOut()
        try { await fetcher(`${hosted}/api/auth/sign-out`, { method: "POST", headers: { Cookie: previous, Origin: hosted, "Content-Type": "application/json" }, body: "{}", redirect: "error", signal: AbortSignal.timeout(8000) }) } catch { /* Local sign-out is complete even while offline. */ }
        return json({ signedOut: true })
      }
      if (url.pathname.startsWith("/desktop/workspace/") && request.method === "POST") {
        if (Number(request.headers.get("content-length") ?? 0) > 2 * 1024 * 1024) return json({ error: "Too large" }, 413)
        return deps.workspace(url.pathname.slice("/desktop/workspace".length), await request.json())
      }
      if (url.pathname.startsWith("/desktop/folder/") && request.method === "POST") {
        const { id, path, content } = await request.json()
        if (typeof id !== "string" || typeof path !== "string") return json({ error: "Invalid folder" }, 400)
        if (url.pathname.endsWith("/mkdir") && deps.folders.mkdir) { await deps.folders.mkdir(id, path); return json({ ok: true }) }
        if (url.pathname.endsWith("/list")) return json(await deps.folders.list(id, path))
        if (url.pathname.endsWith("/read")) return deps.folders.read(id, path)
        if (url.pathname.endsWith("/write")) { await deps.folders.write(id, path, content); return json({ ok: true }) }
      }
      if (allowedApiPath(url.pathname)) {
        if (!cookies.size) {
          const established = await session()
          if (!established.ok) return established
        }
        const response = await fetcher(`${hosted}${url.pathname}${url.search}`, {
          method: request.method,
          headers: { Cookie: cookieHeader(), Origin: hosted, Accept: request.headers.get("accept") ?? "application/json", "Content-Type": request.headers.get("content-type") ?? "application/json" },
          body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
          duplex: "half", redirect: "manual", signal: request.signal,
        } as RequestInit)
        capture(response.headers)
        // Upstream cookies and redirects never reach the local webview.
        const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" })
        for (const key of ["content-type", "content-disposition"]) { const value = response.headers.get(key); if (value) headers.set(key, value) }
        if (response.status === 401) { cookies.clear(); user = null }
        return new Response(response.body, { status: response.status, headers })
      }
      if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/desktop/") || request.method !== "GET") return json({ error: "Not found" }, 404)
      const root = resolve(deps.assets)
      const path = resolve(root, `.${decodeURIComponent(url.pathname)}`)
      if (path !== root && !path.startsWith(root + sep)) return json({ error: "Invalid path" }, 403)
      const file = Bun.file(path)
      const asset = await file.exists() ? file : Bun.file(resolve(root, "index.html"))
      return new Response(asset, { headers: {
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:* wss://*.browserbase.com; frame-src https://www.browserbase.com https://browserbase.com; object-src 'none'; base-uri 'self'; form-action 'self'",
        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
      } })
    } catch {
      return json({ error: "Nova service unavailable. Check the desktop service log and retry." }, 502)
    }
  }
}
