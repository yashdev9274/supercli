import { expect, test } from "bun:test"

import { createDesktopProviders } from "./desktop-providers"

test("providers use the fixed authenticated hosted route and strip non-metadata fields", async () => {
  const providers = createDesktopProviders({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    expect(url).toBe("https://nova.supercodeai.tech/api/desktop/nova/providers?provider=openai")
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token")
    return Response.json({ state: "ready", provider: "openai", providers: [{ id: "openai", label: "OpenAI", apiKey: "never-forward" }], models: [{ id: "model", label: "Model", efforts: [], defaultEffort: null }], config: { apiKey: "never-forward" } })
  } })
  const result = await providers.read("openai")
  expect(result.state).toBe("ready")
  expect(JSON.stringify(result)).not.toContain("never-forward")
  await expect(providers.read("../../secrets")).rejects.toThrow()
})

test("provider auth, network failure and mismatched catalogs fail closed", async () => {
  expect((await createDesktopProviders({ readToken: async () => null }).read()).state).toBe("sign-in-required")
  const options = { readToken: async () => ({ access_token: "token" }) }
  expect((await createDesktopProviders({ ...options, fetcher: async () => { throw new Error("secret") } }).read()).state).toBe("unavailable")
  const result = await createDesktopProviders({ ...options, fetcher: async () => Response.json({ state: "ready", provider: "wrong", providers: [], models: [] }) }).read()
  expect(result.state).toBe("unavailable")
  expect(JSON.stringify(result)).not.toContain("secret")
})
