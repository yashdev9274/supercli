import type prisma from "@super/db"
import type { Prisma } from "@super/db"
import type { CodexSessionStore } from "./codex-app-server"

export type ProviderSessionRecord = {
  thread?: string
  nativeThread?: string
  status?: string
  updatedAt?: string
  activeTurnId?: string
}

export type SessionProvider = "codex-agent" | "claude-code-agent" | "gemini-agent" | "opencode-agent" | "droid-agent" | "cursor-agent" | "devin-agent"

function records(value: unknown): Record<string, ProviderSessionRecord> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, ProviderSessionRecord> : {}
}

export function prismaSessionStore(repository: typeof prisma, provider: SessionProvider): CodexSessionStore {
  return {
    async load(sessionId) {
      const row = await repository.agentSession.findUnique({ where: { id: sessionId }, select: { providerSessionBindings: true } })
      return records(row?.providerSessionBindings)[provider] ?? null
    },
    async save(sessionId, value) {
      await repository.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM agent_session WHERE id = ${sessionId} FOR UPDATE`
        const row = await tx.agentSession.findUniqueOrThrow({ where: { id: sessionId }, select: { providerSessionBindings: true } })
        await tx.agentSession.update({ where: { id: sessionId }, data: {
          providerSessionBindings: { ...records(row.providerSessionBindings), [provider]: value } as Prisma.InputJsonValue,
        } })
      })
    },
  }
}
