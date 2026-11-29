import { expect, test } from "bun:test"

import { createDesktopFeatures } from "./desktop-features"

test("manual run forwards one delivery id to the fixed authenticated endpoint", async () => {
  const input = { id: "a1", text: "Review changes", deliveryId: crypto.randomUUID() }
  const calls: unknown[] = []
  const features = createDesktopFeatures({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(String(init.body)) })
    return new Response(null, { status: 202 })
  } })
  await expect(features.triggerAutomation({ ...input, status: "active" })).rejects.toThrow()
  expect(await features.triggerAutomation(input)).toBe(true)
  expect(calls).toEqual([{ url: "https://nova.supercodeai.tech/api/desktop/nova/features/automations?action=trigger", method: "POST", body: input }])
})

test("manual run never retries ambiguous network failures or non-accepted statuses", async () => {
  for (const status of [null, 200, 401, 409, 503]) {
    let calls = 0
    const features = createDesktopFeatures({ readToken: async () => ({ access_token: "token" }), fetcher: async () => {
      calls++
      if (status === null) throw new Error("connection lost")
      return new Response(null, { status })
    } })
    await expect(features.triggerAutomation({ id: "a1", text: "Review", deliveryId: crypto.randomUUID() })).rejects.toThrow("could not be confirmed")
    expect(calls).toBe(1)
  }
})

test("schedule read and edit roundtrip uses version and preserves trigger indices", async () => {
  const schedules = [{ index: 2, day: 1, hour: 9, minute: 30, timezone: "UTC" }]
  const calls: unknown[] = []
  const features = createDesktopFeatures({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(String(init.body)) : null })
    return init.method === "GET" ? Response.json({ state: "ready", items: [{ id: "a1", title: "Review", description: "", instructions: "Review", status: "paused", canManage: true, version: 3, schedules }] }) : new Response(null, { status: 200 })
  } })
  const automation = await features.readAutomation("a1")
  expect(automation.schedules).toEqual(schedules)
  const input = { id: automation.id, name: automation.title, instructions: automation.instructions, version: automation.version, schedules: automation.schedules }
  expect(await features.editAutomation(input)).toBe(true)
  expect(calls[1]).toEqual({ url: "https://nova.supercodeai.tech/api/desktop/nova/features/automations", method: "PATCH", body: input })
})

test("feature views use fixed endpoints, validate results and never retry uncertain creation", async () => {
  const calls: string[] = []
  const features = createDesktopFeatures({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    calls.push(url)
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token")
    if (init.method === "POST") throw new Error("connection lost")
    return Response.json({ state: "ready", items: [{ id: "a1", title: "Agent", description: "Instructions", status: "active" }] })
  } })
  expect((await features.read("agents")).state).toBe("ready")
  expect(calls[0]).toBe("https://nova.supercodeai.tech/api/desktop/nova/features/agents")
  await expect(features.read("../../secrets")).rejects.toThrow()
  await expect(features.createAgent({ name: "Agent", description: "", instructions: "Review", model: "deepseek-v4-flash", provider: "supercode" })).rejects.toThrow("connection lost")
  expect(calls).toHaveLength(2)
})
