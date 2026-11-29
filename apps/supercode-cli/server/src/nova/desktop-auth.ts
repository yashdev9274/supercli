import open from "open"
import { z } from "zod"

import { getStoredToken } from "../lib/token"

const CLIENT_ID = "ai.supercode.desktop"
const allowedVerificationOrigins = new Set([
  "https://supercode-terminal.vercel.app",
  "https://supercode-8w7e.onrender.com",
  "https://supercli.com",
  "https://www.supercli.com",
])

const deviceSchema = z.object({
  device_code: z.string().min(1).max(2048),
  user_code: z.string().min(1).max(64),
  verification_uri: z.string().url().max(2048),
  verification_uri_complete: z.string().url().max(2048).optional().nullable(),
  expires_in: z.number().int().min(1).max(3600),
  interval: z.number().int().min(1).max(60).optional(),
})

type Fetcher = (url: string, init: RequestInit) => Promise<Response>
type Pending = { deviceCode: string; userCode: string; expiresAt: number; nextPoll: number; interval: number }
const credentialSchema = z.object({
  access_token: z.string().min(1).max(8192).regex(/^\S+$/),
  expiresAt: z.number().finite().nullable(),
  source: z.enum(["desktop", "cli"]),
  identity: z.object({ issuer: z.string().url().max(2048), subject: z.string().min(1).max(256) }).strict().optional(),
}).strict()
type Credential = z.infer<typeof credentialSchema>
export type DesktopIdentity = { issuer: string; subject: string }

export function createDesktopAuth(options: {
  fetcher?: Fetcher
  openBrowser?: (url: string) => Promise<unknown>
  serverUrl?: string
  now?: () => number
  readCliToken?: typeof getStoredToken
} = {}) {
  const fetcher = options.fetcher ?? fetch
  const openBrowser = options.openBrowser ?? open
  const now = options.now ?? Date.now
  const serverUrl = (options.serverUrl ?? "https://supercode-8w7e.onrender.com").replace(/\/+$/, "")
  let pending: Pending | null = null
  let credential: Credential | null = null
  let busy = false
  let generation = 0
  let identityRequest: { credential: Credential; result: Promise<DesktopIdentity | null> } | null = null

  function currentCredential(): Credential | null {
    if (credential && credential.expiresAt !== null && credential.expiresAt <= now()) credential = null
    return credential
  }

  async function identity(): Promise<DesktopIdentity | null> {
    const current = currentCredential()
    if (!current) return null
    if (current.identity?.issuer === serverUrl) return current.identity
    if (identityRequest?.credential === current) return identityRequest.result
    const attempt = generation
    const result = (async () => {
      try {
        const response = await fetcher(`${serverUrl}/api/user/me`, {
          headers: { Authorization: `Bearer ${current.access_token}`, Accept: "application/json" },
          redirect: "error", signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) { await response.body?.cancel(); return null }
        const text = await response.text()
        if (Buffer.byteLength(text) > 64_000) return null
        const user = z.object({ id: z.string().min(1).max(256) }).parse(JSON.parse(text))
        if (generation !== attempt || currentCredential() !== current) return null
        current.identity = { issuer: serverUrl, subject: user.id }
        return current.identity
      } catch { return null }
      finally { if (identityRequest?.credential === current) identityRequest = null }
    })()
    identityRequest = { credential: current, result }
    return result
  }

  async function post(path: string, body: object) {
    return await fetcher(`${serverUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    })
  }

  return {
    async token() {
      const current = currentCredential()
      return current ? { access_token: current.access_token } : null
    },
    identity,
    restore(value: unknown) { generation++; pending = null; credential = value === null ? null : credentialSchema.parse(value) },
    credential() { return credential },
    status() { return { signedIn: Boolean(credential && (credential.expiresAt === null || credential.expiresAt > now())), source: credential?.source ?? null } },
    async importCli() {
      if (busy) return false
      const attempt = ++generation
      const stored = await (options.readCliToken ?? getStoredToken)()
      if (generation !== attempt) return false
      const token = stored?.access_token
      const expiresAt = typeof stored?.expires_at === "string" ? Date.parse(stored.expires_at) : null
      if (typeof token !== "string" || !token || /\s/.test(token) || (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= now()))) return false
      pending = null
      credential = credentialSchema.parse({ access_token: token, expiresAt, source: "cli" })
      return true
    },
    async signOut() {
      generation++
      const current = credential
      pending = null
      credential = null
      if (!current || current.source === "cli") return { state: "signed-out", revocation: "not-required" }
      try {
        const response = await fetcher(`${serverUrl}/api/desktop/session/revoke`, {
          method: "POST", headers: { Authorization: `Bearer ${current.access_token}`, "Content-Type": "application/json" },
          body: "{}", redirect: "error", signal: AbortSignal.timeout(8000),
        })
        await response.body?.cancel()
        return { state: "signed-out", revocation: response.ok || response.status === 401 ? "confirmed" : "unconfirmed" }
      } catch { return { state: "signed-out", revocation: "unconfirmed" } }
    },
    async start() {
      if (busy) return { state: "busy" as const, userCode: null, interval: 5 }
      busy = true
      const attempt = ++generation
      try {
        const response = await post("/api/auth/device/code", { client_id: CLIENT_ID, scope: "openid profile email" })
        if (!response.ok) throw new Error("Device authorization unavailable")
        const device = deviceSchema.parse(await response.json())
        const uri = new URL(device.verification_uri_complete || device.verification_uri)
        if (!allowedVerificationOrigins.has(uri.origin) || uri.username || uri.password || !["/device", "/approve"].includes(uri.pathname)) {
          throw new Error("Untrusted verification URL")
        }
        const interval = device.interval ?? 5
        if (generation !== attempt) return { state: "idle" as const, userCode: null, interval: 5 }
        pending = { deviceCode: device.device_code, userCode: device.user_code, interval, expiresAt: now() + device.expires_in * 1000, nextPoll: now() + interval * 1000 }
        try { await openBrowser(uri.href) } catch { pending = null; throw new Error("Browser could not be opened") }
        return { state: "pending" as const, userCode: device.user_code, interval }
      } catch {
        return { state: "unavailable" as const, userCode: null, interval: 5 }
      } finally { busy = false }
    },
    async poll() {
      if (!pending) return { state: "idle" as const, userCode: null, interval: 5 }
      if (now() >= pending.expiresAt) { pending = null; return { state: "expired" as const, userCode: null, interval: 5 } }
      if (busy || now() < pending.nextPoll) return { state: "pending" as const, userCode: pending.userCode, interval: pending.interval }
      busy = true
      const current = pending
      current.nextPoll = now() + current.interval * 1000
      try {
        const response = await post("/api/auth/device/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: current.deviceCode, client_id: CLIENT_ID })
        const result: unknown = await response.json()
        if (pending !== current) return { state: "idle" as const, userCode: null, interval: 5 }
        if (!response.ok) {
          const error = z.object({ error: z.string() }).safeParse(result)
          if (error.success && error.data.error === "slow_down") {
            current.interval = Math.min(60, current.interval + 5)
            current.nextPoll = now() + current.interval * 1000
          }
          if (error.success && ["authorization_pending", "slow_down"].includes(error.data.error)) return { state: "pending" as const, userCode: current.userCode, interval: current.interval }
          pending = null
          return { state: "denied" as const, userCode: null, interval: 5 }
        }
        const token = z.object({ access_token: credentialSchema.shape.access_token, expires_in: z.number().positive().max(31_536_000).optional() }).parse(result)
        credential = { access_token: token.access_token, expiresAt: token.expires_in ? now() + token.expires_in * 1000 : null, source: "desktop" }
        pending = null
        return { state: "authenticated" as const, userCode: null, interval: 5 }
      } catch {
        if (pending === current) return { state: "pending" as const, userCode: current.userCode, interval: current.interval }
        return { state: "idle" as const, userCode: null, interval: 5 }
      } finally { busy = false }
    },
    cancel() { generation++; pending = null; return { state: "idle" as const, userCode: null, interval: 5 } },
  }
}

export const desktopAuth = createDesktopAuth()
