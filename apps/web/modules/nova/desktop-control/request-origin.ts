export function isComputerRequestOrigin(request: Request): boolean {
  const origin = request.headers.get("origin")
  const site = request.headers.get("sec-fetch-site")
  if (!origin || (site && site !== "same-origin")) return false

  const url = new URL(request.url)
  const host = request.headers.get("host")
  if (!host) return origin === url.origin
  // Next dev can normalize request.url to localhost while preserving the
  // browser-facing nova.localhost Host. Forwarded hosts are not authority.
  if (!/^[a-zA-Z0-9.:[\]-]+$/.test(host)) return false
  try {
    const publicUrl = new URL(`${url.protocol}//${host}`)
    if (publicUrl.host !== host.toLowerCase()) return false
    const expected = publicUrl.host === "nova.supercodeai.tech" ? "https://nova.supercodeai.tech" : publicUrl.origin
    return origin === expected
  } catch { return false }
}
