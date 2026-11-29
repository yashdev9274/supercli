import { desktopAuth } from "./desktop-auth"

export type DesktopApiOptions = {
  readToken?: typeof desktopAuth.token
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
}

/** Fixed hosted destination; device credentials never reach the webview. */
export async function desktopApi(path: string, options: DesktopApiOptions = {}, body?: unknown, method?: "POST" | "PATCH"): Promise<Response> {
  const token = (await (options.readToken ?? desktopAuth.token)())?.access_token
  if (typeof token !== "string" || !token || /\s/.test(token)) return new Response(null, { status: 401 })
  return (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/nova${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(12_000),
  })
}
