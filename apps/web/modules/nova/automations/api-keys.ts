import { createHash, randomBytes } from "node:crypto"

import prisma from "@super/db"

import { automationError, automationMembership } from "./service"

export const API_SCOPES = ["automations:read", "automations:write"] as const
export type ApiScope = (typeof API_SCOPES)[number]

const TOKEN_PREFIX = "nva_"
const MAX_KEYS_PER_ORG = 20

function hashApiToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function createApiToken(): { token: string; hash: string; prefix: string } {
  const token = `${TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`
  return { token, hash: hashApiToken(token), prefix: token.slice(0, 12) }
}

export async function listApiKeys(userId: string) {
  const member = await automationMembership(userId)
  const rows = await prisma.novaApiKey.findMany({
    where: { organizationId: member.organizationId, revokedAt: null },
    orderBy: { createdAt: "desc" }, take: MAX_KEYS_PER_ORG,
    select: { id: true, name: true, prefix: true, scopes: true, lastUsedAt: true, createdAt: true, membership: { select: { user: { select: { name: true } } } } },
  })
  return rows.map((row) => ({
    id: row.id, name: row.name, prefix: row.prefix, scopes: row.scopes as string[],
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(), createdBy: row.membership.user.name,
  }))
}

export async function createApiKey(userId: string, raw: unknown) {
  const member = await automationMembership(userId)
  const input = (raw && typeof raw === "object" ? raw : {}) as { name?: unknown; scopes?: unknown }
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : ""
  if (!name) throw automationError("Key name is required", 400)
  const scopes = Array.isArray(input.scopes) ? input.scopes.filter((scope): scope is ApiScope => API_SCOPES.includes(scope as ApiScope)) : [...API_SCOPES]
  if (!scopes.length) throw automationError("At least one scope is required", 400)
  const existing = await prisma.novaApiKey.count({ where: { organizationId: member.organizationId, revokedAt: null } })
  if (existing >= MAX_KEYS_PER_ORG) throw automationError(`API key limit reached (${MAX_KEYS_PER_ORG})`, 409)
  const credential = createApiToken()
  const row = await prisma.novaApiKey.create({
    data: { organizationId: member.organizationId, membershipId: member.id, name, prefix: credential.prefix, tokenHash: credential.hash, scopes },
    select: { id: true, name: true, prefix: true, createdAt: true },
  })
  return { key: { ...row, createdAt: row.createdAt.toISOString() }, token: credential.token }
}

export async function revokeApiKey(userId: string, keyId: string): Promise<void> {
  const member = await automationMembership(userId)
  const changed = await prisma.novaApiKey.updateMany({ where: { id: keyId, organizationId: member.organizationId, revokedAt: null }, data: { revokedAt: new Date() } })
  if (changed.count !== 1) throw automationError("API key not found", 404)
}

export type ApiKeyAuth = { userId: string; organizationId: string; membershipId: string; scopes: string[] }

// Bearer-token auth for the public automations API. Returns null on any failure.
export async function authenticateApiKey(request: Request): Promise<ApiKeyAuth | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (nva_[A-Za-z0-9_-]{32})$/)?.[1]
  if (!token) return null
  const key = await prisma.novaApiKey.findUnique({ where: { tokenHash: hashApiToken(token) }, include: { membership: { select: { id: true, userId: true, organizationId: true, status: true } } } })
  if (!key || key.revokedAt || key.membership.status !== "active") return null
  void prisma.novaApiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined)
  return { userId: key.membership.userId, organizationId: key.organizationId, membershipId: key.membership.id, scopes: key.scopes as string[] }
}

export function requireScope(auth: ApiKeyAuth, scope: ApiScope): void {
  if (!auth.scopes.includes(scope)) throw automationError(`API key missing scope: ${scope}`, 403)
}

// Session-free entry point for the public automations API.
export async function automationApiUser(request: Request, scope: ApiScope): Promise<string> {
  const auth = await authenticateApiKey(request)
  if (!auth) throw automationError("Invalid or missing API key", 401)
  requireScope(auth, scope)
  return auth.userId
}
