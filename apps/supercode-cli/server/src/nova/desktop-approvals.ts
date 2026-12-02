import { z } from "zod"

import { desktopAuth } from "./desktop-auth"
import { desktopApi, type DesktopApiOptions } from "./desktop-api"

const approvalSchema = z.object({
  id: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  toolInvocationId: z.string().min(1).max(128).nullable(),
  normalizedArgsHash: z.string().min(1).max(256),
  capability: z.string().min(1).max(256),
  status: z.string().min(1).max(64),
  expiresAt: z.string().max(64),
  mutation: z.object({ tool: z.string().max(128), text: z.string().max(20_000), target: z.record(z.string(), z.union([z.string().max(2048), z.number()])) }).nullable(),
})

export async function listDesktopApprovals(options: {
  readToken?: typeof desktopAuth.token
  fetcher?: (url: string, init: RequestInit) => Promise<Response>
} = {}) {
  const stored = await (options.readToken ?? desktopAuth.token)()
  const token = stored?.access_token
  if (typeof token !== "string" || !token || /\s/.test(token)) return { state: "sign-in-required" as const, approvals: [] }
  try {
    const response = await (options.fetcher ?? fetch)("https://nova.supercodeai.tech/api/desktop/nova/approvals", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(8_000),
    })
    if (response.status === 401) return { state: "sign-in-required" as const, approvals: [] }
    if (!response.ok) throw new Error("Approvals unavailable")
    const result = z.object({ approvals: z.array(approvalSchema).max(1000) }).parse(await response.json())
    return { state: "ready" as const, approvals: result.approvals.map((item) => ({
      ...item,
      preview: item.mutation ? JSON.stringify(item.mutation, null, 2) : null,
    })) }
  } catch { return { state: "unavailable" as const, approvals: [] } }
}

const decisionSchema = z.object({
  approvalId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  decision: z.enum(["approved", "denied"]),
  sessionId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  toolInvocationId: z.string().min(1).max(128).nullable(),
  capability: z.string().min(1).max(256),
  normalizedArgsHash: z.string().min(1).max(256),
}).strict()

export async function decideDesktopApproval(input: unknown, options: DesktopApiOptions = {}) {
  const parsed = decisionSchema.safeParse(input)
  if (!parsed.success) return { state: "invalid", status: null }
  const { approvalId, ...decision } = parsed.data
  try {
    const response = await desktopApi(`/approvals/${approvalId}`, options, decision)
    if (response.status === 401) return { state: "sign-in-required", status: null }
    if (response.status === 409 || response.status === 404) return { state: "stale", status: null }
    if (response.status === 403) return { state: "forbidden", status: null }
    if (!response.ok) return { state: "unavailable", status: null }
    const result = z.object({ approval: approvalSchema }).parse(await response.json())
    return { state: "ready", status: result.approval.status }
  } catch {
    // The decision may already have committed. Refresh instead of retrying it.
    return { state: "unavailable", status: null }
  }
}
