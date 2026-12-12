import { afterAll, beforeEach, expect, mock, test } from "bun:test"

const originalUrl = process.env.SUPERCODE_TERMINAL_API_URL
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
  agentSession: {
    findFirst: async () => ({ localWorkspaceBinding: null }),
    findUniqueOrThrow: async () => ({ objective: "Review attached files", nextSequence: sequence }),
    update: async () => ({ nextSequence: ++sequence }),
    updateMany: async () => ({ count: 1 }),
  },
  agentSessionMessage: {
    findMany: async () => [{ sequence: 1, role: "user", content: "Explain the attached file" }],
  },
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
    message: {
      id: "message_1",
      sessionId: "session_1",
      surfaceId: "surface_web",
      sequence: 1,
      role: "user",
      content: "Explain the attached file",
      senderType: "member",
      senderId: "web_user",
      createdAt: new Date().toISOString(),
      localAttachments: [
        { id: "file_1", name: "util.ts", mediaType: "text/plain", size: 32 },
      ],
    },
    runId: "run_1",
    surfaceId: "surface_web",
    latestSequence: 1,
  }
})

mock.module("@super/db", () => ({ default: db }))
mock.module("./service", () => ({ activateQueuedDelivery: async () => { throw new Error("Unexpected queued activation in this fixture") }, postSessionMessage: postMessage }))

const requests: Array<{
  path: string
  body: { messages?: Array<{ role: string; content: string | Array<{ type?: string; text?: string; image_url?: { url: string } }> }> }
}> = []
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname
    const body = await request.json()
    requests.push({ path, body })
    if (path === "/api/composio/tools") return Response.json({ tools: [] })
    return new Response(
      JSON.stringify({ type: "text", content: "The attached util exports add()." }) +
        "\n" +
        JSON.stringify({ type: "finish", reason: "stop" }) +
        "\n",
    )
  },
})

beforeEach(() => {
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

test("local attachments reach the harness and metadata-only tags reach message persistence", async () => {
  const events = []
  for await (const event of runWebTurn({
    userId: "user_1",
    sessionId: "session_1",
    content: "Explain the attached file",
    harnessToken: "cli-session",
    localAttachments: [
      {
        id: "file_1",
        kind: "text",
        name: "util.ts",
        mediaType: "text/plain",
        size: 32,
        text: "export function add(a: number, b: number) { return a + b }",
      },
      {
        id: "img_1",
        kind: "image",
        name: "ui.png",
        mediaType: "image/png",
        size: 12,
        dataBase64: "aGVsbG8=",
      },
    ],
  })) {
    events.push(event)
  }

  const userMessage = requests
    .find((request) => request.path === "/api/ai/chat")
    ?.body.messages?.find((message) => message.role === "user")
  const content = userMessage?.content
  const text = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: { type?: string; text?: string }) => part.text ?? "").join("\n")
      : ""

  expect(text).toContain("<nova_local_files>")
  expect(text).toContain("export function add")
  expect(text).toContain("util.ts")
  expect(text).toContain("untrusted user-provided")
  expect(text).toContain("ui.png")
  expect(Array.isArray(content) && content.some((part) => part.type === "image_url" && part.image_url?.url === "data:image/png;base64,aGVsbG8=")).toBe(true)
  expect(postMessage.mock.calls[0]?.[0]).toMatchObject({
    localAttachments: [
      {
        id: "file_1",
        kind: "text",
        name: "util.ts",
      },
      {
        id: "img_1",
        kind: "image",
        name: "ui.png",
      },
    ],
  })
  expect(events.some((event) => event.type === "finish" && event.reason === "stop")).toBe(true)
})

test("oversized local attachment batches fail before the harness is called", async () => {
  const events = []
  for await (const event of runWebTurn({
    userId: "user_1",
    sessionId: "session_1",
    content: "Explain the attached file",
    harnessToken: "cli-session",
    localAttachments: Array.from({ length: 17 }, (_, i) => ({
      id: `f${i}`,
      kind: "text" as const,
      name: `f${i}.ts`,
      mediaType: "text/plain",
      size: 1,
      text: "x",
    })),
  })) {
    events.push(event)
  }

  expect(events.some((event) => event.type === "error")).toBe(true)
  expect(postMessage).not.toHaveBeenCalled()
  expect(requests).toHaveLength(0)
})
