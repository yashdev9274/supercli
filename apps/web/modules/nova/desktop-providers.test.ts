import { expect, test } from "bun:test"

import { createDesktopProviderService, createDesktopProvidersHandler } from "./desktop-providers"
import type { ChatTransport } from "./harness/agent"

const transport: ChatTransport = async function* () { yield { type: "finish", reason: "stop" } }
const signal = new AbortController().signal
function service(overrides: Partial<Parameters<typeof createDesktopProviderService>[0]> = {}) {
  return createDesktopProviderService({
    providers: async () => [{ id: "supercode", label: "Cloud" }, { id: "openai", label: "OpenAI" }, { id: "codex", label: "Codex" }],
    cloudModels: [{ id: "cloud", label: "Cloud model", efforts: ["low", "high"], defaultEffort: "low" }],
    defaultModel: "cloud",
    readSaved: async () => ({ apiKey: "private-key", baseUrl: "https://private.invalid", headers: { secret: "private-header" }, models: [{ id: "saved", label: "Saved model" }] }),
    savedCatalog: async () => [{ id: "remote", label: "Remote model" }],
    savedTransport: (_provider, config) => { expect(config.apiKey).toBe("private-key"); return transport },
    codex: async () => ({ catalog: async () => [{ id: "codex-model", label: "Codex model", efforts: ["high"], defaultEffort: "high" }], prepare: async () => transport }),
    ...overrides,
  })
}

test("catalog exposes explicit metadata only and never saved credential config", async () => {
  const result = await service().catalog("u", "openai", signal)
  expect(result.models).toEqual([{ id: "saved", label: "Saved model", efforts: [], defaultEffort: null }])
  expect(JSON.stringify(result)).not.toContain("private")
})

test("provider resolution validates models and efforts and creates parent and child transports", async () => {
  const resolver = service()
  expect(await resolver.prepare("u", {}, signal)).toEqual({ provider: "supercode", model: "cloud", effort: "low" })
  await expect(resolver.prepare("u", { provider: "openai", model: "other" }, signal)).rejects.toThrow("available model")
  await expect(resolver.prepare("u", { provider: "openai", model: "saved", effort: "high" }, signal)).rejects.toThrow("reasoning effort")
  const saved = await resolver.prepare("u", { provider: "openai", model: "saved" }, signal)
  expect(saved.chatTransport).toBe(transport)
  expect(await saved.childTransport?.()).toBe(transport)
  const codex = await resolver.prepare("u", { provider: "codex", model: "codex-model" }, signal)
  expect(codex.effort).toBe("high")
  expect(codex.chatTransport).toBe(transport)
  expect(await codex.childTransport?.()).toBe(transport)
})

test("disabled providers and removed credentials cannot be used", async () => {
  await expect(service({ providers: async () => [] }).prepare("u", { provider: "openai", model: "saved" }, signal)).rejects.toThrow("Connect and enable")
  await expect(service({ readSaved: async () => null }).prepare("u", { provider: "openai", model: "saved" }, signal)).rejects.toThrow("Reconnect and enable")
  const resolver = service({ readSaved: async () => ({ apiKey: "private-key" }) })
  expect((await resolver.catalog("u", "openai", signal)).models[0]?.id).toBe("remote")
  await expect(resolver.prepare("u", { provider: "openai", model: "guessed" }, signal)).rejects.toThrow()
})

test("catalog route enforces bearer auth, validates selectors, strips fields and sanitizes errors", async () => {
  let authenticated = false
  const GET = createDesktopProvidersHandler({ getUser: async () => { authenticated = true; return { id: "u" } }, catalog: async () => ({ ...await service().catalog("u", "openai", signal), apiKey: "private-key" }) })
  expect((await GET(new Request("https://nova.test/providers"))).status).toBe(401)
  expect(authenticated).toBe(false)
  const request = (query = "") => new Request(`https://nova.test/providers${query}`, { headers: { Authorization: "Bearer token" } })
  expect((await GET(request("?provider=../bad"))).status).toBe(400)
  const response = await GET(request("?provider=openai"))
  expect(response.headers.get("cache-control")).toBe("no-store")
  expect(await response.text()).not.toContain("private")
  const failing = createDesktopProvidersHandler({ getUser: async () => ({ id: "u" }), catalog: async () => { throw new Error("private-key") } })
  const failure = await failing(request())
  expect(failure.status).toBe(502)
  expect(await failure.text()).not.toContain("private")
})
