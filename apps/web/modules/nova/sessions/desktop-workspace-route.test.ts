import { beforeEach, expect, test } from "bun:test"
import { NextRequest } from "next/server"
import { createDesktopWorkspaceHandlers } from "../local-projects/desktop-workspace-route"

let allowed = true
let conflict = false
const calls: unknown[] = []
const binding = { workspaceId: "w1", projectId: "p1", sourceRef: "", baseSha: "", mode: "current" as const }
class BindingError extends Error { constructor(message: string, readonly status: number) { super(message) } }
const { GET, POST } = createDesktopWorkspaceHandlers({
  getUser: async () => allowed ? { id: "user-1" } : null,
  getBinding: async (userId, sessionId) => { calls.push({ userId, sessionId }); return binding },
  bind: async (userId, sessionId, value) => {
    calls.push({ userId, sessionId, binding: value })
    if (conflict) throw new BindingError("Session changed", 409)
    return value
  },
  errorStatus: (error) => error instanceof BindingError ? error.status : null,
})
const context = { params: Promise.resolve({ sessionId: "s1" }) }
const request = (body?: unknown) => new NextRequest("https://nova.example/api/desktop/nova/sessions/s1/workspace", {
  method: body === undefined ? "GET" : "POST",
  headers: { authorization: "Bearer test-token", "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
beforeEach(() => { allowed = true; conflict = false; calls.length = 0 })

test("workspace read and bind use the authenticated owner", async () => {
  expect(await (await GET(request(), context)).json()).toEqual({ binding })
  expect(await (await POST(request({ binding }), context)).json()).toEqual({ binding })
  expect(calls).toEqual([{ userId: "user-1", sessionId: "s1" }, { userId: "user-1", sessionId: "s1", binding }])
})

test("workspace route rejects unauthenticated and malformed requests", async () => {
  allowed = false
  expect((await GET(request(), context)).status).toBe(401)
  expect((await POST(request({ binding }), context)).status).toBe(401)
  allowed = true
  expect((await POST(request({ binding: { ...binding, mode: "unsafe" } }), context)).status).toBe(400)
  expect((await GET(request(), { params: Promise.resolve({ sessionId: "../secret" }) })).status).toBe(400)
  expect(calls).toEqual([])
})

test("workspace binding conflicts are not retried or replaced", async () => {
  conflict = true
  expect((await POST(request({ binding }), context)).status).toBe(409)
  expect(calls).toHaveLength(1)
})
