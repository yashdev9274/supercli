import { afterAll, beforeEach, expect, mock, test } from "bun:test"

const originalUrl = process.env.SUPERCODE_TERMINAL_API_URL
let allowed = true
let sequence = 2
const activities: Array<Record<string, unknown>> = []
const invocations = new Map<string, Record<string, unknown>>()
let invocationSeq = 0
const toolInvocation = {
  upsert: async ({ where, create }: { where: { idempotencyKey: string }; create: Record<string, unknown> }) => {
    const key = where.idempotencyKey
    let row = invocations.get(key)
    if (!row) {
      row = { id: `inv_${++invocationSeq}`, status: "pending", result: null, ...create }
      invocations.set(key, row)
    }
    return row
  },
  updateMany: async ({ where, data }: { where: { id?: string; runId?: string; status?: string | { in?: string[] } }; data: Record<string, unknown> }) => {
    let count = 0
    for (const row of invocations.values()) {
      if (where.id !== undefined && row.id !== where.id) continue
      if (where.runId !== undefined && row.runId !== where.runId) continue
      const status = where.status
      if (typeof status === "string" && row.status !== status) continue
      if (status && typeof status === "object" && Array.isArray(status.in) && !status.in.includes(String(row.status))) continue
      Object.assign(row, data)
      count++
    }
    return { count }
  },
  findUniqueOrThrow: async ({ where }: { where: { id?: string; idempotencyKey?: string } }) => {
    for (const row of invocations.values()) {
      if (row.id === where.id || row.idempotencyKey === where.idempotencyKey) return row
    }
    throw new Error("Invocation not found")
  },
  findUnique: async () => null,
  findFirst: async () => null,
  count: async () => 0,
}
const db = {
  user: { findUnique: async () => ({ organizationId: "org_1", email: "user@example.com" }) },
  organizationMembership: { findUnique: async () => ({ status: "active" }) },
  repository: { findFirst: async () => allowed ? { id: "repo_1", owner: "nova", name: "example", fullName: "nova/example" } : null },
  agentSession: {
    findUniqueOrThrow: async () => ({ objective: "Explain referenced code", nextSequence: sequence }),
    findFirst: async () => ({ localWorkspaceBinding: null, activeRunId: null, parentSessionId: null, policySnapshot: null }),
    update: async () => ({ nextSequence: ++sequence }),
    updateMany: async () => ({ count: 1 }),
  },
  agentSessionMessage: { findMany: async () => [{ sequence: 1, role: "user", content: "Explain this file" }] },
  agentActivity: {
    findMany: async () => [],
    create: async ({ data }: { data: Record<string, unknown> }) => {
      activities.push(data)
      return { ...data, id: `activity_${activities.length}`, createdAt: new Date() }
    },
  },
  agentRun: {
    updateMany: async () => ({ count: 1 }),
    findUniqueOrThrow: async () => ({ cancellationAt: null, status: "executing" }),
    findFirst: async () => null,
  },
  toolInvocation,
  $transaction: async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(db),
}
const postMessage = mock(async (input: unknown) => {
  if (!input || typeof input !== "object") throw new Error("Missing message input")
  return {
    message: { id: "message_1", sessionId: "session_1", surfaceId: "surface_web", sequence: 1, role: "user", content: "Explain this file", senderType: "member", senderId: "web_user", createdAt: new Date().toISOString() },
    runId: "run_1", surfaceId: "surface_web", latestSequence: 1,
  }
})

mock.module("@super/db", () => ({ default: db }))
mock.module("./service", () => ({ activateQueuedDelivery: async () => { throw new Error("Unexpected queued activation in this fixture") }, postSessionMessage: postMessage }))
mock.module("@/modules/github/lib/github", () => ({ getGithubTokenForUser: async () => "fixture-token" }))
mock.module("octokit", () => ({ Octokit: class {
  rest = { repos: { getContent: async () => ({ data: { type: "file", size: 50, content: Buffer.from("export function verifySession() { return 'verified' }").toString("base64"), encoding: "base64", sha: "fixture-file-sha" } }) } }
} }))

const requests: Array<{ path: string; body: { messages?: Array<{ role: string; content: string }> } }> = []
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname
    const body = await request.json()
    requests.push({ path, body })
    if (path === "/api/composio/tools") return Response.json({ tools: [] })
    return new Response(JSON.stringify({ type: "text", content: "The referenced file verifies a session." }) + "\n" + JSON.stringify({ type: "finish", reason: "stop" }) + "\n")
  },
})
beforeEach(() => {
  allowed = true
  sequence = 2
  activities.length = 0
  requests.length = 0
  postMessage.mockClear()
  process.env.SUPERCODE_TERMINAL_API_URL = server.url.toString().replace(/\/$/, "")
})
afterAll(() => {
  server.stop(true)
  if (originalUrl === undefined) delete process.env.SUPERCODE_TERMINAL_API_URL
  else process.env.SUPERCODE_TERMINAL_API_URL = originalUrl
})
const { runWebTurn } = await import("./turn")

test("resolved file references reach the harness and canonical tags reach message persistence", async () => {
  const events = []
  for await (const event of runWebTurn({ userId: "user_1", sessionId: "session_1", content: "Explain this file", harnessToken: "cli-session", references: [{ kind: "files", id: "repo_1:src/auth.ts" }] })) events.push(event)
  const context = requests.find((request) => request.path === "/api/ai/chat")?.body.messages?.map((message) => message.content).join("\n") ?? ""
  expect(context).toContain("verifySession")
  expect(context).toContain("fixture-file-sha")
  expect(context).toContain("untrusted context")
  expect(postMessage.mock.calls[0]?.[0]).toMatchObject({ references: [{ kind: "files", id: "repo_1:src/auth.ts", label: "src/auth.ts", description: "nova/example" }] })
  expect(events.some((event) => event.type === "finish" && event.reason === "stop")).toBe(true)
})

test("a revoked reference fails before saving a message or calling the harness", async () => {
  allowed = false
  const events = []
  for await (const event of runWebTurn({ userId: "user_1", sessionId: "session_1", content: "Explain this file", harnessToken: "cli-session", references: [{ kind: "files", id: "repo_1:src/auth.ts" }] })) events.push(event)
  expect(events.some((event) => event.type === "error" && event.message.includes("unavailable"))).toBe(true)
  expect(postMessage).not.toHaveBeenCalled()
  expect(requests).toHaveLength(0)
})
