import { expect, test } from "bun:test"
import type prisma from "@super/db"
import { prismaSessionStore } from "./session-store"

test("provider replacement keeps native IDs separate and never overwrites workspace binding", async () => {
  const row = { providerSessionBindings: {} as Record<string, unknown>, localWorkspaceBinding: { workspaceId: "local", sourceRef: "main" } }
  const workspace = structuredClone(row.localWorkspaceBinding)
  const db = {
    agentSession: {
      findUnique: async () => row,
      findUniqueOrThrow: async () => row,
      update: async ({ data }: { data: Partial<typeof row> }) => Object.assign(row, data),
    },
    $queryRaw: async () => [],
    $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
  }
  const codex = prismaSessionStore(db as unknown as typeof prisma, "codex-agent")
  const claude = prismaSessionStore(db as unknown as typeof prisma, "claude-code-agent")
  await codex.save("public-thread", { thread: "codex-native", status: "idle" })
  expect(await claude.load("public-thread")).toBeNull()
  await claude.save("public-thread", { thread: "claude-native", status: "idle" })
  expect(await codex.load("public-thread")).toMatchObject({ thread: "codex-native" })
  expect(await claude.load("public-thread")).toMatchObject({ thread: "claude-native" })
  expect(row.localWorkspaceBinding).toEqual(workspace)
})
