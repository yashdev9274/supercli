import { expect, test } from "bun:test"

import { createDesktopFeatures } from "./desktop-features"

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
