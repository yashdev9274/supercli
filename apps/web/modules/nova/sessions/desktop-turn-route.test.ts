import { beforeEach, expect, test } from "bun:test"
import { NextRequest } from "next/server"

import { createDesktopTurnHandler } from "./desktop-turn-route"

const calls: Array<Record<string, unknown>> = []
let allowed = true
let bound = false
const workspaceChecks: unknown[] = []
const POST = createDesktopTurnHandler({
  getUser: async () => allowed ? { id: "user-1" } : null,
  getBinding: async () => {
    const binding = bound ? { sourceRef: "", baseSha: "" } : null
    workspaceChecks.push(binding)
    return binding
  },
  runTurn: async function* (input) {
    calls.push(input)
    yield { type: "text", content: "Hello" }
    yield { type: "finish", reason: "completed" }
  },
})
const context = { params: Promise.resolve({ sessionId: "session-1" }) }
const request = (body: object) => new NextRequest("http://localhost/api/desktop/nova/sessions/session-1/turn", { method: "POST", headers: { authorization: "Bearer test-token", "content-type": "application/json" }, body: JSON.stringify(body) })

beforeEach(() => { calls.length = 0; workspaceChecks.length = 0; allowed = true; bound = false })

test("forwards validated workspace context and source bytes to the turn engine", async () => {
  bound = true
  const localWorktree = { sourceRef: "", baseSha: "", paths: ["README.md"] }
  const localAttachments = [{ id: "source-0", kind: "text", name: "README.md", mediaType: "text/plain", size: 2, text: "é" }]
  const response = await POST(request({ content: "Explain", clientMessageId: "m1", model: "deepseek-v4-flash", localWorktree, localAttachments }), context)
  expect(response.status).toBe(200)
  await response.text()
  expect(workspaceChecks).toEqual([{ sourceRef: "", baseSha: "" }])
  expect(calls[0]).toMatchObject({ localWorktree, localAttachments })
})

test("rejects oversized, malformed and unbound project context before running", async () => {
  const base = { content: "Explain", clientMessageId: "m1", model: "deepseek-v4-flash" }
  const file = { id: "source-0", kind: "text", name: "README.md", mediaType: "text/plain", size: 1, text: "a" }
  expect((await POST(request({ ...base, localAttachments: [file] }), context)).status).toBe(400)
  expect((await POST(request({ ...base, localWorktree: { sourceRef: "", baseSha: "", paths: ["../secret"] } }), context)).status).toBe(400)
  expect(calls).toHaveLength(0)
})

test("streams desktop cloud chat through the Nova turn engine", async () => {
  const response = await POST(request({ content: "Hello", clientMessageId: "message-1", model: "deepseek-v4-flash" }), context)
  expect(response.status).toBe(200)
  expect(await response.text()).toContain('"content":"Hello"')
  expect(calls[0]).toMatchObject({ userId: "user-1", sessionId: "session-1", provider: "supercode", mode: "chat", harnessToken: "test-token" })
})

test("rejects unauthorized requests and attempts to select privileged options", async () => {
  allowed = false
  expect((await POST(request({ content: "Hello", clientMessageId: "m1", model: "x" }), context)).status).toBe(401)
  allowed = true
  expect((await POST(request({ content: "Hello", clientMessageId: "m1", model: "x", mode: "agent" }), context)).status).toBe(400)
  expect((await POST(request({ content: "Hello", clientMessageId: "m1", model: "unsupported" }), context)).status).toBe(400)
  expect(calls).toHaveLength(0)
})

test("bound threads cannot silently fall back to cloud or supply mismatched workspace context", async () => {
  bound = true
  const base = { content: "Hi", clientMessageId: "m1", model: "deepseek-v4-flash" }
  expect((await POST(request(base), context)).status).toBe(409)
  expect((await POST(request({ ...base, localWorktree: { sourceRef: "refs/heads/other", baseSha: "", paths: [] } }), context)).status).toBe(409)
  expect(calls).toHaveLength(0)
})
