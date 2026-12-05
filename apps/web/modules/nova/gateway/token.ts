import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * Per-session bearer grants for the Nova Agent Gateway (web lane).
 * Stateless HMAC-signed token: `v1.<payload>.<sig>` where payload is
 * base64url JSON { sessionId, userId, exp }. Same signing pattern as
 * modules/integrations/lib/oauth-state.ts (BETTER_AUTH_SECRET).
 */

export type GatewayGrant = { sessionId: string; userId: string; exp: number }

const SECRET = () => {
  const value = process.env.NOVA_GATEWAY_SECRET || process.env.BETTER_AUTH_SECRET
  if (!value) throw new Error("BETTER_AUTH_SECRET is required for gateway grants")
  return value
}
const TTL_MS = 24 * 60 * 60 * 1000

function sign(payload: string): string {
  return createHmac("sha256", SECRET()).update(payload).digest("base64url")
}

export function issueGatewayGrant(input: { sessionId: string; userId: string }, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ sessionId: input.sessionId, userId: input.userId, exp: now + TTL_MS })).toString("base64url")
  return `v1.${payload}.${sign(payload)}`
}

export function verifyGatewayGrant(token: string, now = Date.now()): GatewayGrant | null {
  const parts = token.split(".")
  if (parts.length !== 3 || parts[0] !== "v1") return null
  const [, payload, sig] = parts
  const expected = Buffer.from(sign(payload!))
  const actual = Buffer.from(sig!)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  try {
    const grant = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as GatewayGrant
    if (typeof grant.sessionId !== "string" || typeof grant.userId !== "string" || typeof grant.exp !== "number" || grant.exp < now) return null
    return grant
  } catch {
    return null
  }
}
