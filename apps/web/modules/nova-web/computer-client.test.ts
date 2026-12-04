import { expect, test } from "bun:test"
import { NovaComputerClient, selectComputer, type ConnectedComputer } from "./computer-client"

const device = (id: string, online = true): ConnectedComputer => ({ id, displayName: id, state: "enabled", online, enabled: true, lastSeenAt: null })
test("automatically selects one desktop, and never guesses between multiple computers", () => {
  expect(selectComputer([device("one")], null)?.id).toBe("one")
  expect(selectComputer([device("one"), device("two")], null)).toBeNull()
  expect(selectComputer([device("one", false), device("two")], "one")?.id).toBe("one")
})
test("desktop discovery uses account authentication without a pairing request", async () => {
  const urls: string[] = []
  const client = new NovaComputerClient("user", async (url) => { urls.push(String(url)); return Response.json({ devices: [device("desktop")] }) })
  expect(await client.status()).toMatchObject({ deviceId: "desktop", connected: true, enabled: true })
  expect(urls).toEqual(["/api/nova/computer-use"])
})

test("default browser fetch keeps its global receiver for discovery and enabling", async () => {
  const original = globalThis.fetch
  const requests: Array<{ url: string; method?: string }> = []
  globalThis.fetch = function (this: unknown, input: string | URL | Request, init?: RequestInit) {
    if (this !== globalThis) throw new TypeError("Illegal invocation")
    requests.push({ url: String(input), method: init?.method })
    return Promise.resolve(Response.json({ devices: [device("desktop")] }))
  } as typeof fetch
  try {
    const client = new NovaComputerClient("user")
    expect(await client.status()).toMatchObject({ deviceId: "desktop", connected: true })
    await client.setEnabled("desktop", true)
    expect(requests).toEqual([
      { url: "/api/nova/computer-use", method: undefined },
      { url: "/api/nova/computer-use", method: "POST" },
    ])
  } finally {
    globalThis.fetch = original
  }
})

test("requesting Mac access returns only a valid app link", async () => {
  const url = `nova-computer://connect?code=${"a".repeat(43)}`
  const client = new NovaComputerClient("web-account", async (path, init) => {
    expect(path).toBe("/api/nova/computer-use/link")
    expect(init?.method).toBe("POST")
    return Response.json({ url, expiresAt: new Date(Date.now() + 60_000).toISOString() })
  })
  expect((await client.connect()).url).toBe(url)
  const invalid = new NovaComputerClient("web-account", async () => Response.json({ url: "https://evil.example", expiresAt: new Date().toISOString() }))
  await expect(invalid.connect()).rejects.toThrow("Invalid Mac")
})

test("disconnect explicitly revokes the selected computer", async () => {
  const client = new NovaComputerClient("web-account", async (path, init) => {
    expect(path).toBe("/api/nova/computer-use")
    expect(JSON.parse(String(init?.body))).toEqual({ deviceId: "linked", disconnect: true })
    return Response.json({ ok: true })
  })
  await client.disconnect("linked")
})

test("enable waits for the desktop helper instead of treating the server request as readiness", async () => {
  let polls = 0
  const client = new NovaComputerClient("user", async () => {
    polls++
    return Response.json({ devices: [{ ...device("this-mac"), state: polls < 3 ? "enable-requested" : "enabled", enabled: polls >= 3 }] })
  })
  expect(await client.waitUntilEnabled("this-mac", undefined, 0)).toMatchObject({ enabled: true, deviceId: "this-mac" })
  expect(polls).toBe(3)
})

test("helper permission and startup failures remain actionable instead of reporting enabled", async () => {
  for (const state of ["permission-required", "error"]) {
    const client = new NovaComputerClient("user", async () => Response.json({ devices: [{ ...device("this-mac"), state, enabled: false }] }))
    await expect(client.waitUntilEnabled("this-mac", undefined, 0)).rejects.toThrow(state === "permission-required" ? "Accessibility" : "helper could not start")
  }
  const controller = new AbortController()
  controller.abort()
  const client = new NovaComputerClient("user", async () => { throw new Error("Cancelled setup must not make requests") })
  await expect(client.waitUntilEnabled("this-mac", controller.signal)).rejects.toThrow()
})
