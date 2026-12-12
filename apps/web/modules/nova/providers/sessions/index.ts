import prismaType from "@super/db"
import "server-only"

import { codexAccountId, createCodexCredentials } from "@super/codex-runtime/credentials"
import { refreshCodexTokens } from "@super/codex-runtime/provider"

import { codexContextForUser } from "../../codex/server"
import { dispatchAgentServerRequest } from "../agent-interactions"
import { readProviderConfigForUser } from "../../provider-credentials/server"
import { createAcpSessionManager } from "./acp-session"
import { createClaudeSessionManager, type ClaudeSessionTokens } from "./claude-session"
import { createDroidSessionManager } from "./droid-session"
import { createCodexSessionManager, type CodexSessionTokens } from "./codex-app-server"
import { createCursorSessionManager } from "./cursor-session"
import { createDevinSessionManager } from "./devin-session"

import { prismaSessionStore, type SessionProvider } from "./session-store"

export { prismaSessionStore, type ProviderSessionRecord } from "./session-store"

function gatewayOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_APP_BASE_URL
    || process.env.BETTER_AUTH_URL
    || process.env.NEXT_PUBLIC_APP_URL
    || process.env.NEXT_PUBLIC_BETTER_AUTH_URL
    || "http://localhost:3000"
  return raw.replace(/\/+$/, "")
}

async function sessionUserId(sessionId: string): Promise<string | null> {
  const row = await prismaType.agentSession.findUnique({
    where: { id: sessionId },
    select: { initiatorMembership: { select: { userId: true } } },
  })
  return row?.initiatorMembership?.userId ?? null
}

async function sessionTokens(sessionId: string): Promise<CodexSessionTokens | null> {
  const userId = await sessionUserId(sessionId)
  if (!userId) return null
  try {
    // sessionId doubles as the codex login-attempt scope; credential reads
    // only need the membership binding, which codexContextForUser resolves.
    const context = await codexContextForUser(userId, sessionId)
    const credentials = createCodexCredentials(context, (tokens) => refreshCodexTokens(tokens))
    const credential = await credentials.read()
    return {
      access_token: credential.tokens.access_token,
      refresh_token: credential.tokens.refresh_token,
      id_token: credential.tokens.id_token,
      account_id: codexAccountId(credential.tokens),
    }
  } catch {
    return null
  }
}

/**
 * A persisted activeTurnId means the previous runtime died mid-turn (server
 * restart or provider crash). Mark the orphaned run interrupted so the UI
 * can offer a resume; awaiting_input runs are excluded — journal-lane pauses
 * survive restarts by design.
 */
async function reconcileOrphanedTurn(sessionId: string, activeRunId?: string) {
  const orphaned = await prismaType.agentRun.findMany({
    where: {
      agentSessionId: sessionId,
      ...(activeRunId ? { id: { not: activeRunId } } : {}),
      status: { in: ["queued", "gathering_context", "planning", "executing", "delivering"] },
    },
    select: { id: true },
  })
  if (!orphaned.length) return
  const ids = orphaned.map((run) => run.id)
  await prismaType.agentRun.updateMany({
    where: { id: { in: ids } },
    data: { status: "interrupted", completedAt: new Date(), version: { increment: 1 } },
  })
  await prismaType.agentSession.updateMany({
    where: { id: sessionId, activeRunId: { in: ids } },
    data: { activeRunId: null },
  })
}

let manager: ReturnType<typeof createCodexSessionManager> | null = null

export function getCodexSessionManager(deps: {
  prisma: typeof prismaType
  getTokens: (sessionId: string) => Promise<CodexSessionTokens | null>
  getUserId: (sessionId: string) => Promise<string | null>
  gatewayOrigin: string
}) {
  if (!manager) {
    manager = createCodexSessionManager({
      store: prismaSessionStore(deps.prisma, "codex-agent"),
      getTokens: deps.getTokens,
      getUserId: deps.getUserId,
      gatewayOrigin: deps.gatewayOrigin,
      onServerRequest: (sessionId, request) => dispatchAgentServerRequest(sessionId, request),
      onOrphanedTurn: reconcileOrphanedTurn,
    })
  }
  return manager
}

/** Production-wired manager for web agent-lane turns. */
export function codexAgentSessionManager() {
  return getCodexSessionManager({
    prisma: prismaType,
    getTokens: sessionTokens,
    getUserId: sessionUserId,
    gatewayOrigin: gatewayOrigin(),
  })
}

/**
 * Claude Code setup tokens are long-lived OAuth credentials (sk-ant-oat…);
 * anything else is treated as a plain Anthropic API key. Server env vars
 * act as a fallback for self-hosted deployments.
 */
function splitClaudeCredential(raw: string): ClaudeSessionTokens {
  return raw.startsWith("sk-ant-oat") ? { oauthToken: raw } : { apiKey: raw }
}

async function claudeSessionTokens(sessionId: string): Promise<ClaudeSessionTokens | null> {
  const userId = await sessionUserId(sessionId)
  if (userId) {
    try {
      const state = await readProviderConfigForUser(userId, "claude-code")
      if (state.config?.apiKey) return splitClaudeCredential(state.config.apiKey)
    } catch { /* fall through to env */ }
  }
  const oauth = process.env.CLAUDE_CODE_OAUTH_TOKEN?.trim()
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim()
  if (oauth || apiKey) return { ...(oauth ? { oauthToken: oauth } : {}), ...(apiKey ? { apiKey } : {}) }
  return null
}

let claudeManager: ReturnType<typeof createClaudeSessionManager> | null = null

export function getClaudeSessionManager(deps: {
  prisma: typeof prismaType
  getTokens: (sessionId: string) => Promise<ClaudeSessionTokens | null>
  getUserId: (sessionId: string) => Promise<string | null>
  gatewayOrigin: string
}) {
  if (!claudeManager) {
    claudeManager = createClaudeSessionManager({
      store: prismaSessionStore(deps.prisma, "claude-code-agent"),
      getTokens: deps.getTokens,
      getUserId: deps.getUserId,
      gatewayOrigin: deps.gatewayOrigin,
      onOrphanedTurn: reconcileOrphanedTurn,
    })
  }
  return claudeManager
}

/** Production-wired manager for web Claude Code agent-lane turns. */
export function claudeAgentSessionManager() {
  return getClaudeSessionManager({
    prisma: prismaType,
    getTokens: claudeSessionTokens,
    getUserId: sessionUserId,
    gatewayOrigin: gatewayOrigin(),
  })
}

/**
 * ACP agent credentials: the user's stored provider key (google → GEMINI_API_KEY,
 * opencode → OPENCODE_API_KEY) is injected as the CLI's expected env var.
 * Server env vars pass through via process.env for self-hosted setups.
 */
function acpEnvFor(credentialProvider: string, envVar: string) {
  return async (sessionId: string): Promise<Record<string, string | undefined>> => {
    const userId = await sessionUserId(sessionId)
    if (!userId) return {}
    try {
      const state = await readProviderConfigForUser(userId, credentialProvider)
      if (state.config?.apiKey) return { [envVar]: state.config.apiKey }
    } catch { /* env passthrough covers self-hosted deployments */ }
    return {}
  }
}

let geminiManager: ReturnType<typeof createAcpSessionManager> | null = null
let opencodeManager: ReturnType<typeof createAcpSessionManager> | null = null

function acpDeps(provider: SessionProvider) {
  return {
    getUserId: sessionUserId,
    gatewayOrigin: gatewayOrigin(),
    store: prismaSessionStore(prismaType, provider),
    onOrphanedTurn: reconcileOrphanedTurn,
  }
}

/** Production-wired ACP manager for Gemini CLI agent-lane turns. */
export function geminiAgentSessionManager() {
  if (!geminiManager) {
    geminiManager = createAcpSessionManager({
      ...acpDeps("gemini-agent"),
      command: process.env.GEMINI_BIN ?? "gemini",
      args: ["--experimental-acp"],
      getEnv: acpEnvFor("google", "GEMINI_API_KEY"),
    })
  }
  return geminiManager
}

/** Production-wired ACP manager for OpenCode agent-lane turns. */
export function opencodeAgentSessionManager() {
  if (!opencodeManager) {
    opencodeManager = createAcpSessionManager({
      ...acpDeps("opencode-agent"),
      command: process.env.OPENCODE_BIN ?? "opencode",
      args: ["acp"],
      getEnv: acpEnvFor("opencode", "OPENCODE_API_KEY"),
    })
  }
  return opencodeManager
}

let droidManager: ReturnType<typeof createDroidSessionManager> | null = null

/**
 * Factory Droid authenticates via the user's `droid` CLI login
 * (~/.factory credentials) or FACTORY_API_KEY — both pass through
 * process.env, so no vault credential mapping is needed.
 */
export function droidAgentSessionManager() {
  if (!droidManager) {
    droidManager = createDroidSessionManager({
      ...acpDeps("droid-agent"),
    })
  }
  return droidManager
}

async function cursorApiKey(sessionId: string): Promise<string | null> {
  const userId = await sessionUserId(sessionId)
  if (!userId) return null
  try {
    const state = await readProviderConfigForUser(userId, "cursor")
    return state.config?.apiKey ?? null
  } catch {
    return null
  }
}

let cursorManager: ReturnType<typeof createCursorSessionManager> | null = null

/** Production-wired manager for web Cursor Cloud Agent lane turns. */
export function cursorAgentSessionManager() {
  if (!cursorManager) {
    cursorManager = createCursorSessionManager({
      getApiKey: cursorApiKey,
      getUserId: sessionUserId,
      gatewayOrigin: gatewayOrigin(),
      store: prismaSessionStore(prismaType, "cursor-agent"),
      onOrphanedTurn: reconcileOrphanedTurn,
    })
  }
  return cursorManager
}

let devinManager: ReturnType<typeof createDevinSessionManager> | null = null

/**
 * Devin authenticates with a service-user/personal access token scoped to
 * an organization — server env vars only (DEVIN_API_KEY + DEVIN_ORG_ID).
 */
export function devinAgentSessionManager() {
  if (!devinManager) {
    devinManager = createDevinSessionManager({
      getCredentials: async () => {
        const apiKey = process.env.DEVIN_API_KEY?.trim()
        const orgId = process.env.DEVIN_ORG_ID?.trim()
        return apiKey && orgId ? { apiKey, orgId } : null
      },
      store: prismaSessionStore(prismaType, "devin-agent"),
      onOrphanedTurn: reconcileOrphanedTurn,
    })
  }
  return devinManager
}
