import { afterEach, expect, test } from "bun:test"
import { createLoginReturn } from "./login-return"
const bridges: Array<ReturnType<typeof createLoginReturn>> = []
afterEach(() => { for (const bridge of bridges.splice(0)) bridge.close() })
const state = "a".repeat(43)
function fixture(complete = async (_state: string, _token: string) => new Response("Signed in"), now?: () => number) {
  const bridge = createLoginReturn(complete, { ports: [0], now })
  bridges.push(bridge)
  return bridge
}
function request(url: string, cookie?: string) {
  return new Request(url, { headers: { Host: new URL(url).host, ...(cookie ? { Cookie: cookie } : {}) } })
}
test("uses the existing hosted Nova redirect and accepts its callback once for the same browser", async () => {
  const calls: string[][] = []
  const bridge = fixture(async (state, token) => { calls.push([state, token]); return new Response("Signed in") })
  const start = await bridge.start(state)
  const begin = await bridge.fetch(request(start))
  expect(begin.status).toBe(303)
  const hosted = new URL(begin.headers.get("location")!)
  expect(hosted.origin).toBe("https://supercode-terminal.vercel.app")
  expect(hosted.pathname).toBe("/sign-in")
  expect(hosted.searchParams.get("redirect")).toBe(`${new URL(start).origin}/app`)
  expect(hosted.searchParams.has("desktop_callback")).toBe(false)
  const cookie = begin.headers.get("set-cookie")!.split(";")[0]!
  const callback = `${new URL(start).origin}/api/auth/cli/callback?token=one-time-token&redirect=/app`
  expect((await bridge.fetch(request(callback))).status).toBe(403)
  expect((await bridge.fetch(request(callback, "nova_login_state=wrong"))).status).toBe(403)
  expect((await bridge.fetch(request(callback, cookie))).status).toBe(200)
  expect(calls).toEqual([[state, "one-time-token"]])
  expect((await bridge.fetch(request(callback, cookie))).status).toBe(403)
})
test("denies stale, foreign-host and unbound browser callbacks", async () => {
  let clock = 0
  const bridge = fixture(undefined, () => clock)
  const start = await bridge.start(state)
  expect((await bridge.fetch(new Request(start, { headers: { Host: "evil.test" } }))).status).toBe(403)
  clock = 300001
  expect((await bridge.fetch(request(start))).status).toBe(403)
  expect((await bridge.fetch(request(`${new URL(start).origin}/api/auth/cli/callback?token=unused&redirect=/app`, `nova_login_state=${state}`))).status).toBe(403)
})
