import { z } from "zod"

import { desktopAuth } from "./desktop-auth"

const sessionSchema = z.object({
  id: z.string().min(1).max(128),
  objective: z.string().max(20_000),
  status: z.string().max(64),
  updatedAt: z.string().max(64),
  activeRunId: z.string().max(128).nullable(),
})
const messageSchema = z.object({
  id: z.string().min(1).max(128),
  role: z.enum(["user", "assistant", "system", "tool"]),
  content: z.string().max(100_000),
  sequence: z.number().int().positive(),
})
const activitySchema = z.object({
  id: z.string().min(1).max(128),
  sequence: z.number().int().positive(),
  type: z.string().min(1).max(100),
  status: z.string().min(1).max(100),
  title: z.string().max(20_000).nullable(),
  body: z.string().max(100_000).nullable(),
})

/** Read Nova Web's existing desktop API without exposing the CLI token to the UI. */
export async function listDesktopSessions(options: {
  readToken?: typeof desktopAuth.token
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
} = {}) {
  const stored = await (options.readToken ?? desktopAuth.token)()
  const token = stored?.access_token
  if (typeof token !== "string" || !token || /\s/.test(token)) {
    return { state: "sign-in-required" as const, sessions: [] }
  }
  try {
    const response = await (options.fetcher ?? fetch)("https://nova.supercodeai.tech/api/desktop/nova/sessions", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    })
    if (response.status === 401) return { state: "sign-in-required" as const, sessions: [] }
    if (!response.ok) throw new Error("Nova service unavailable")
    const data = z.object({ sessions: z.array(sessionSchema).max(1000) }).parse(await response.json())
    return { state: "ready" as const, sessions: data.sessions }
  } catch {
    return { state: "unavailable" as const, sessions: [] }
  }
}

export async function readDesktopSession(sessionId: string, options: {
  readToken?: typeof desktopAuth.token
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
  after?: number
} = {}) {
  const after = options.after ?? 0
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId) || !Number.isSafeInteger(after) || after < 0) return { state: "unavailable" as const, messages: [], activities: [], hasMore: false, nextSequence: 0 }
  const stored = await (options.readToken ?? desktopAuth.token)()
  const token = stored?.access_token
  if (typeof token !== "string" || !token || /\s/.test(token)) return { state: "sign-in-required" as const, messages: [], activities: [], hasMore: false, nextSequence: after }
  try {
    const response = await (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/nova/sessions/${sessionId}/sync?after=${after}&limit=100`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    })
    if (response.status === 401) return { state: "sign-in-required" as const, messages: [], activities: [], hasMore: false, nextSequence: after }
    if (!response.ok) throw new Error("Nova service unavailable")
    const data = z.object({ messages: z.array(messageSchema).max(100), activities: z.array(activitySchema).max(100), hasMore: z.boolean(), nextSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).parse(await response.json())
    if (data.nextSequence < after || (data.hasMore && data.nextSequence <= after)) throw new Error("Invalid session cursor")
    return { state: "ready" as const, ...data }
  } catch {
    return { state: "unavailable" as const, messages: [], activities: [], hasMore: false, nextSequence: after }
  }
}

export async function createDesktopSession(objective: string, options: {
  readToken?: typeof desktopAuth.token
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
} = {}) {
  const value = objective.trim()
  if (!value || value.length > 20_000) return { state: "invalid" as const, session: null }
  const stored = await (options.readToken ?? desktopAuth.token)()
  const token = stored?.access_token
  if (typeof token !== "string" || !token || /\s/.test(token)) return { state: "sign-in-required" as const, session: null }
  try {
    const response = await (options.fetcher ?? fetch)("https://nova.supercodeai.tech/api/desktop/nova/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ objective: value, mode: "agent" }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    })
    if (response.status === 401) return { state: "sign-in-required" as const, session: null }
    if (!response.ok) throw new Error("Nova service unavailable")
    const data = z.object({ session: sessionSchema }).parse(await response.json())
    return { state: "ready" as const, session: data.session }
  } catch {
    // A timeout can occur after the server committed. Never retry automatically.
    return { state: "unavailable" as const, session: null }
  }
}
