import { afterAll, beforeEach, expect, mock, test } from "bun:test"

let signedIn = true
let configured = true
const connections: unknown[] = []
mock.module("@super/auth/server", () => ({
  auth: { api: { getSession: async () => signedIn ? { user: { id: "user" } } : null } },
}))
mock.module("@/modules/integrations/lib/org", () => ({ ensureUserOrganization: async () => "org" }))
mock.module("@/modules/integrations/lib/connect-flow", () => ({
  beginProviderConnect: async (input: unknown) => {
    connections.push(input)
    return configured
      ? { ok: true, redirectUrl: "https://connect.composio.dev/bot-account" }
      : { ok: false, error: "composio_not_configured" }
  },
}))

const originalClientId = process.env.NOVA_LINEAR_CLIENT_ID
const originalSecret = process.env.NOVA_CONNECTOR_STATE_SECRET
const { POST: authorize } = await import("../../../app/api/nova/connectors/[provider]/authorize/route")
const { POST: connect } = await import("../../../app/api/nova/connectors/[provider]/connect/route")
const { verifyConnectorState } = await import("./state")
const request = () => new Request("https://nova.example/api/nova/connectors/linear/authorize", { method: "POST" })
const params = (provider = "linear") => ({ params: Promise.resolve({ provider }) })

beforeEach(() => {
  signedIn = true
  configured = true
  connections.length = 0
  process.env.NOVA_LINEAR_CLIENT_ID = "test-linear-client"
  process.env.NOVA_CONNECTOR_STATE_SECRET = "test-connector-secret"
})
afterAll(() => {
  if (originalClientId === undefined) delete process.env.NOVA_LINEAR_CLIENT_ID
  else process.env.NOVA_LINEAR_CLIENT_ID = originalClientId
  if (originalSecret === undefined) delete process.env.NOVA_CONNECTOR_STATE_SECRET
  else process.env.NOVA_CONNECTOR_STATE_SECRET = originalSecret
})

test("bot installation returns JSON with fresh signed state for the system browser", async () => {
  const response = await authorize(request(), params())
  expect(response.status).toBe(200)
  expect(response.headers.get("location")).toBeNull()
  expect(response.headers.get("cache-control")).toBe("no-store")
  const url = new URL((await response.json()).redirectUrl)
  expect(url.origin).toBe("https://linear.app")
  expect(url.searchParams.get("actor")).toBe("app")
  expect(verifyConnectorState(url.searchParams.get("state")!)).toMatchObject({
    userId: "user", organizationId: "org", provider: "linear", returnTo: "web",
  })
  expect(url.searchParams.get("scope")).toContain("app:assignable")
})

test("bot account setup authorizes the organization account used by replies", async () => {
  const response = await connect(request(), params())
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ redirectUrl: "https://connect.composio.dev/bot-account" })
  expect(connections).toEqual([{ userId: "user", provider: "linear", returnTo: "nova" }])
})

test("both actions reject unauthenticated requests and unknown providers", async () => {
  for (const action of [authorize, connect]) {
    signedIn = false
    expect((await action(request(), params())).status).toBe(401)
    signedIn = true
    expect((await action(request(), params("unknown"))).status).toBe(404)
  }
  expect(connections).toHaveLength(0)
})

test("missing hosted configuration produces actionable errors instead of dead controls", async () => {
  delete process.env.NOVA_LINEAR_CLIENT_ID
  const bot = await authorize(request(), params())
  expect(bot.status).toBe(503)
  expect((await bot.json()).error).toContain("Linear bot installation is not configured")
  configured = false
  const account = await connect(request(), params())
  expect(account.status).toBe(503)
  expect((await account.json()).error).toContain("enable Composio")
})
