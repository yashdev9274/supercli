import { equalSecret } from "./gateway"

const TERMINAL_ORIGIN = "https://supercode-terminal.vercel.app"
const statePattern = /^[A-Za-z0-9_-]{43}$/
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'" }

/** Uses the Nova localhost origins already allowed by the existing web sign-in page. */
export function createLoginReturn(complete: (state: string, token: string) => Promise<Response>, options: { ports?: number[]; now?: () => number } = {}) {
  const now = options.now ?? Date.now
  let server: ReturnType<typeof Bun.serve> | null = null
  let origin = ""
  let pending: { state: string; expiresAt: number } | null = null
  const fetch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    if (url.origin !== origin || request.headers.get("host") !== new URL(origin).host) return new Response("Invalid login host", { status: 403, headers })
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers })
    if (url.pathname === "/desktop/start") {
      const state = url.searchParams.get("state") ?? ""
      if (!pending || pending.expiresAt <= now() || !equalSecret(state, pending.state)) return new Response("Sign-in expired. Start again from Nova.", { status: 403, headers })
      const login = new URL("/sign-in", TERMINAL_ORIGIN)
      login.searchParams.set("redirect", `${origin}/app`)
      return new Response(null, { status: 303, headers: { ...headers, Location: login.href, "Set-Cookie": `nova_login_state=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=300` } })
    }
    if (url.pathname === "/api/auth/cli/callback") {
      const state = request.headers.get("cookie")?.split(/;\s*/).find(value => value.startsWith("nova_login_state="))?.slice("nova_login_state=".length) ?? ""
      const token = url.searchParams.get("token") ?? ""
      if (!pending || pending.expiresAt <= now() || !equalSecret(state, pending.state) || !/^[A-Za-z0-9_-]{1,512}$/.test(token) || url.searchParams.get("redirect") !== "/app") return new Response("Invalid or expired desktop sign-in. Start again from Nova.", { status: 403, headers })
      pending = null
      try {
        const response = await complete(state, token)
        const resultHeaders = new Headers(response.headers)
        for (const [key, value] of Object.entries(headers)) resultHeaders.set(key, value)
        resultHeaders.set("Set-Cookie", "nova_login_state=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0")
        return new Response(response.body, { status: response.status, headers: resultHeaders })
      } catch {
        return new Response("Could not complete sign-in. Return to Nova and try again.", { status: 502, headers })
      }
    }
    return new Response("Not found", { status: 404, headers })
  }
  return {
    async start(state: string): Promise<string> {
      if (!statePattern.test(state)) throw new Error("Invalid login state")
      if (!server) {
        // These exact origins are already supported by Nova Web's deployed auth client.
        for (const port of options.ports ?? [3003, 3000]) {
          try {
            origin = `http://nova.localhost:${port}`
            server = Bun.serve({ hostname: "127.0.0.1", port, maxRequestBodySize: 1024, fetch })
            origin = `http://nova.localhost:${server.port}`
            break
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error
          }
        }
      }
      if (!server) throw new Error("Close the local web server on port 3003 or 3000, then try signing in again.")
      pending = { state, expiresAt: now() + 5 * 60_000 }
      return `${origin}/desktop/start?state=${state}`
    },
    fetch,
    close() { pending = null; server?.stop(true); server = null },
  }
}
