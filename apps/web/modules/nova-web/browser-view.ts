export function browserLiveViewUrl(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null
    if (url.hostname !== "www.browserbase.com" && url.hostname !== "browserbase.com") return null
    if (![
      "/devtools/inspector.html",
      "/devtools-fullscreen/inspector.html",
      "/devtools-fullscreen-compiled/index.html",
    ].includes(url.pathname)) return null
    return url.href
  } catch { return null }
}

/** Hide provider chrome while retaining the signed websocket query verbatim. */
export function browserEmbedUrl(value: unknown, showNavigation = false): string | null {
  const validated = browserLiveViewUrl(value)
  if (!validated) return null
  const url = new URL(validated)
  // Older Nova servers still return debuggerUrl. Upgrade that legacy viewer
  // to Browserbase's documented fullscreen entry point; its 308 destination
  // must also be allowed by the desktop navigation handler.
  if (url.pathname === "/devtools/inspector.html") {
    url.pathname = "/devtools-fullscreen/inspector.html"
  }
  // Keep the original query encoding (including embedded signed websocket URLs).
  // Appending is enough unless an older link explicitly enabled the navbar.
  const query = url.search.slice(1).split("&").filter((part) => (
    part && !new URLSearchParams(part).has("navbar")
  ))
  url.search = `${query.join("&")}${query.length ? "&" : ""}navbar=${showNavigation ? "true" : "false"}`
  return url.href
}
