import { expect, mock, test } from "bun:test"

import type { NovaReference } from "../references/contracts"

const reference: NovaReference = { kind: "files", id: "repo_1:src/auth.ts", label: "src/auth.ts", description: "nova/example" }
let sequence = 1
let messageData: Record<string, unknown> | undefined
let activityData: Record<string, unknown> | undefined
let duplicate = false
let activeRunId: string | null = null
let localBinding: { workspaceId: string } | null = null
let workspaceBusy = false
let agentId: string | null = null
let agentBusy = false
let routineBusy = false
const db = {
  organizationMembership: { findUnique: async () => ({ id: "membership_1", status: "active" }) },
  agentSession: {
    findFirst: async (query: { where: { localWorkspaceBinding?: unknown; agentId?: string } }) => query.where.localWorkspaceBinding ? (workspaceBusy ? { id: "other-thread" } : null) : query.where.agentId ? (agentBusy ? { id: "other-agent-thread" } : null) : ({ id: "session_1", status: "active", nextSequence: sequence, activeRunId, localWorkspaceBinding: localBinding, agentId }),
    findUniqueOrThrow: async () => ({ nextSequence: sequence, activeRunId: "run_1" }),
    update: async ({ data }: { data: { nextSequence?: { increment: number } } }) => {
      sequence += data.nextSequence?.increment ?? 0
      return { nextSequence: sequence }
    },
  },
  sessionSurface: {
    findUnique: async () => ({ id: "surface_web", status: "active" }),
    update: async () => ({}),
  },
  agentSessionMessage: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      messageData = { ...data, id: "message_1", createdAt: new Date() }
      return messageData
    },
    findFirst: async () => duplicate ? { ...messageData, agentSession: { nextSequence: sequence, activeRunId: "run_1" } } : null,
    findMany: async () => messageData ? [messageData] : [],
    update: async ({ data }: { data: Record<string, unknown> }) => {
      messageData = { ...messageData, ...data }
      return messageData
    },
  },
  novaAgent: { findFirst: async () => ({ id: "agent" }) },
  novaAgentRoutineRun: { findFirst: async () => routineBusy ? { id: "routine-run" } : null },
  agentRun: { create: async () => ({ id: "run_1" }) },
  agentActivity: {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      activityData = { ...data, id: "activity_1", createdAt: new Date() }
      return activityData
    },
    findMany: async () => activityData ? [activityData] : [],
  },
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(db),
}
mock.module("@super/db", () => ({ default: db }))
mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => "org_1" }))
// Other session tests mock "./service" process-wide; the query suffix bypasses
// that leaked mock so this file exercises the real module against its own db.
const serviceSpecifier = "./service?real"
const { postSessionMessage, syncAgentSession } = await import(serviceSpecifier)

test("reference chips are persisted, hydrated on sync, and retained for duplicate message IDs", async () => {
  const posted = await postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Explain this file", clientMessageId: "client_1", surface: "web", references: [reference] })
  expect(messageData?.metadata).toMatchObject({ references: [reference] })
  expect(posted?.message.references).toEqual([reference])
  const sync = await syncAgentSession({ userId: "user_1", sessionId: "session_1", afterSequence: 0 })
  const message = sync?.messages[0] as (NonNullable<typeof sync>["messages"][number] & { references?: NovaReference[] }) | undefined
  expect(message?.references).toEqual([reference])
  duplicate = true
  const repeated = await postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Explain this file", clientMessageId: "client_1", surface: "web", references: [] })
  expect(repeated?.message.references).toEqual([reference])
})


test("a second tab cannot replace the active writer; an idempotent resend still returns its original message", async () => {
  activeRunId = "run_1"
  duplicate = false
  const previous = sequence
  await expect(postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Conflicting work", clientMessageId: "client_2" })).rejects.toThrow("still working")
  expect(sequence).toBe(previous)
  duplicate = true
  expect((await postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Explain this file", clientMessageId: "client_1" }))?.replayed).toBe(true)
})

test("another conversation holding the same local workspace blocks a new writer", async () => {
  activeRunId = null
  duplicate = false
  localBinding = { workspaceId: "same-device-workspace" }
  workspaceBusy = true
  const previous = sequence
  await expect(postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Edit files", clientMessageId: "client_3" })).rejects.toThrow("still working")
  expect(sequence).toBe(previous)
})


test("agent capacity is shared by chats and routine deliveries", async () => {
  activeRunId = null
  duplicate = false
  localBinding = null
  workspaceBusy = false
  agentId = "agent"
  agentBusy = true
  const previous = sequence
  await expect(postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Task", clientMessageId: "client_4" })).rejects.toThrow("still working")
  agentBusy = false
  routineBusy = true
  await expect(postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Task", clientMessageId: "client_5" })).rejects.toThrow("still working")
  expect(sequence).toBe(previous)
})


test("queueable deliveries persist while capacity is held without replacing the active writer", async () => {
  duplicate = false
  activeRunId = "existing-run"
  const posted = await postSessionMessage({ userId: "user_1", sessionId: "session_1", content: "Deferred task", clientMessageId: "queued-client", deliveryRequest: { content: "Deferred task", provider: "supercode", mode: "chat" } })
  expect(posted?.queued).toBe(true)
  expect(activityData).toMatchObject({ status: "queued", title: "Task queued" })
  expect(activeRunId).toBe("existing-run")
})
