import { expect, test } from "bun:test"

import { createDesktopFeatureHandlers } from "./desktop-features"

test("automation schedule edits preserve indexed schedules and reject invalid or duplicated entries", async () => {
  const calls: unknown[] = []
  const handlers = createDesktopFeatureHandlers({
    getUser: async () => ({ id: "owner", email: "owner@example.invalid" }),
    load: async () => [], createAgent: async () => {},
    editAutomation: async (userId, input) => { calls.push({ userId, input }) },
  })
  const context = { params: Promise.resolve({ feature: "automations" }) }
  const schedule = { index: 2, day: 5, hour: 17, minute: 30, timezone: "Asia/Kolkata" }
  const input = { id: "a1", name: "Review", instructions: "Review changes", version: 3, schedules: [schedule] }
  const request = (value: unknown) => new Request("https://nova.example", { method: "PATCH", body: JSON.stringify(value) })
  for (const schedules of [[{ ...schedule, day: 7 }], [{ ...schedule, timezone: "bad" }], [schedule, schedule], [{ ...schedule, type: "webhook" }]]) {
    expect((await handlers.PATCH(request({ ...input, schedules }), context)).status).toBe(400)
  }
  expect(calls).toEqual([])
  expect((await handlers.PATCH(request(input), context)).status).toBe(200)
  expect(calls).toEqual([{ userId: "owner", input }])
})

test("manual runs authenticate, validate delivery identity and report uncertain acceptance without retrying", async () => {
  let authenticated = false
  let fail = false
  const calls: unknown[] = []
  const handlers = createDesktopFeatureHandlers({
    getUser: async () => authenticated ? { id: "owner", email: "owner@example.invalid" } : null,
    load: async () => [], createAgent: async () => {},
    triggerAutomation: async (userId, input) => { calls.push({ userId, input }); if (fail) throw new Error("lost connection") },
  })
  const context = { params: Promise.resolve({ feature: "automations" }) }
  const input = { id: "a1", text: "Review current changes", deliveryId: crypto.randomUUID() }
  const request = (value: unknown) => new Request("https://nova.example?action=trigger", { method: "POST", body: JSON.stringify(value) })
  expect((await handlers.POST(request(input), context)).status).toBe(401)
  authenticated = true
  expect((await handlers.POST(request({ ...input, runAsMembershipId: "victim" }), context)).status).toBe(400)
  expect((await handlers.POST(request({ ...input, deliveryId: "not-uuid" }), context)).status).toBe(400)
  expect((await handlers.POST(request(input), context)).status).toBe(202)
  expect(calls).toEqual([{ userId: "owner", input }])
  fail = true
  const response = await handlers.POST(request(input), context)
  expect(response.status).toBe(503)
  expect((await response.json()).error).toContain("Refresh before retrying")
  expect(calls).toHaveLength(2)
})

test("desktop features authenticate before loading and preserve owner identity", async () => {
  let allowed = false
  const calls: unknown[] = []
  const handlers = createDesktopFeatureHandlers({
    getUser: async () => allowed ? { id: "owner", email: "owner@example.invalid" } : null,
    load: async (feature, user) => { calls.push({ feature, user }); return [{ id: "agent-1", title: "Agent", description: "Own agent", status: "active" }] },
    createAgent: async (userId, input) => { calls.push({ userId, input }) },
  })
  const context = { params: Promise.resolve({ feature: "agents" }) }
  expect((await handlers.GET(new Request("https://nova.example"), context)).status).toBe(401)
  expect(calls).toEqual([])
  allowed = true
  const response = await handlers.GET(new Request("https://nova.example"), context)
  expect(response.headers.get("cache-control")).toBe("no-store")
  expect((await response.json()).items).toHaveLength(1)
  expect(calls[0]).toEqual({ feature: "agents", user: { id: "owner", email: "owner@example.invalid" } })
  expect((await handlers.GET(new Request("https://nova.example"), { params: Promise.resolve({ feature: "../secrets" }) })).status).toBe(404)
  const input = { name: "Reviewer", description: "", instructions: "Review changes", provider: "supercode", model: "deepseek-v4-flash" }
  expect((await handlers.POST(new Request("https://nova.example", { method: "POST", body: JSON.stringify(input) }), context)).status).toBe(201)
  expect(calls[1]).toEqual({ userId: "owner", input })
  expect((await handlers.POST(new Request("https://nova.example", { method: "POST", body: JSON.stringify({ ...input, userId: "victim" }) }), context)).status).toBe(400)
  expect(calls).toHaveLength(2)
})

test("weekly schedules and status changes cannot select another run-as account or unsupported action", async () => {
  const calls: unknown[] = []
  const handlers = createDesktopFeatureHandlers({
    getUser: async () => ({ id: "owner", email: "owner@example.invalid" }),
    load: async () => [], createAgent: async () => {},
    createWeekly: async (userId, input) => { calls.push({ userId, input }) },
    change: async (userId, feature, input) => { calls.push({ userId, feature, input }) },
  })
  const context = { params: Promise.resolve({ feature: "automations" }) }
  const input = { name: "Weekly review", instructions: "Review my changes", day: 1, hour: 9, minute: 0, timezone: "Asia/Kolkata" }
  const request = (value: unknown) => new Request("https://nova.example", { method: "POST", body: JSON.stringify(value) })
  expect((await handlers.POST(request({ ...input, runAsMembershipId: "victim" }), context)).status).toBe(400)
  expect((await handlers.POST(request({ ...input, timezone: "invalid" }), context)).status).toBe(400)
  expect(calls).toEqual([])
  expect((await handlers.POST(request(input), context)).status).toBe(201)
  expect(calls[0]).toEqual({ userId: "owner", input })
  expect((await handlers.PATCH(request({ id: "a1", status: "active" }), context)).status).toBe(200)
  expect(calls[1]).toEqual({ userId: "owner", feature: "automations", input: { id: "a1", status: "active" } })
  expect((await handlers.PATCH(request({ id: "a1", status: "archived" }), context)).status).toBe(400)
  expect(calls).toHaveLength(2)
})

test("agent edits are owner-scoped and reject extra fields", async () => {
  const calls: unknown[] = []
  let authenticated = false
  const handlers = createDesktopFeatureHandlers({
    getUser: async () => authenticated ? { id: "owner", email: "owner@example.invalid" } : null,
    load: async () => [], createAgent: async () => {},
    editAgent: async (userId, input) => { calls.push({ userId, input }) },
    loadAgent: async (userId, id) => { calls.push({ userId, id }); return { id, title: "Reviewer", description: "Reviews", instructions: "Review changes", status: "active", canManage: true } },
  })
  const context = { params: Promise.resolve({ feature: "agents" }) }
  const input = { id: "a1", name: "Reviewer", description: "Reviews", instructions: "Review changes" }
  const request = (value: unknown) => new Request("https://nova.example", { method: "PATCH", body: JSON.stringify(value) })
  expect((await handlers.PATCH(request(input), context)).status).toBe(401)
  authenticated = true
  expect((await handlers.GET(new Request("https://nova.example?agentId=../bad"), context)).status).toBe(400)
  const detail = await handlers.GET(new Request("https://nova.example?agentId=a1"), context)
  expect((await detail.json()).items[0].instructions).toBe("Review changes")
  expect((await handlers.PATCH(request({ ...input, provider: "other" }), context)).status).toBe(400)
  expect((await handlers.PATCH(request(input), context)).status).toBe(200)
  expect(calls).toEqual([{ userId: "owner", id: "a1" }, { userId: "owner", input }])
})

test("automation edits bind the authenticated user and require a version", async () => {
  const calls: unknown[] = []
  const handlers = createDesktopFeatureHandlers({
    getUser: async () => ({ id: "owner", email: "owner@example.invalid" }),
    load: async () => [], createAgent: async () => {},
    loadAutomation: async (userId, id) => { calls.push({ userId, id }); return { id, title: "Review", description: "", instructions: "Review changes", status: "paused", version: 3, canManage: true } },
    editAutomation: async (userId, input) => { calls.push({ userId, input }); if (input.version !== 3) throw new Error("conflict") },
  })
  const context = { params: Promise.resolve({ feature: "automations" }) }
  const request = (value: unknown) => new Request("https://nova.example", { method: "PATCH", body: JSON.stringify(value) })
  const input = { id: "a1", name: "Review", instructions: "Review changes", version: 3 }
  expect((await handlers.GET(new Request("https://nova.example?automationId=a1"), context)).status).toBe(200)
  expect((await handlers.PATCH(request({ ...input, version: 0 }), context)).status).toBe(400)
  expect((await handlers.PATCH(request({ ...input, triggers: [] }), context)).status).toBe(400)
  expect((await handlers.PATCH(request(input), context)).status).toBe(200)
  expect((await handlers.PATCH(request({ ...input, version: 2 }), context)).status).toBe(409)
  expect(calls[0]).toEqual({ userId: "owner", id: "a1" })
  expect(calls[1]).toEqual({ userId: "owner", input })
})
