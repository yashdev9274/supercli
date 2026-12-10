import { expect, mock, test } from "bun:test"

let configured = true
const prepared: unknown[][] = []
mock.module("../codex/runtime", () => ({ createCodexRuntime: () => ({ prepare: async (...args: unknown[]) => { prepared.push(args); return async function* () {} } }) }))
mock.module("../codex/server", () => ({ codexContextForUser: async () => ({}) }))
mock.module("../harness/managed", () => ({ isManagedProvider: (provider: string) => provider === "supercode", managedTransportPair: () => ({ chatTransport: async function* () {} }) }))
mock.module("../provider-credentials/server", () => ({
  isProviderCredentialProvider: (provider: string) => provider === "ollama",
  readProviderConfigForUser: async () => ({ provider: "ollama", config: configured ? { models: [{ id: "local-model" }] } : null }),
}))
mock.module("../provider-credentials/runtime", () => ({ createProviderTransport: () => async function* () {} }))
const { routineInference } = await import("./inference")
const signal = new AbortController().signal

test("cloud routines get a default model; other providers cannot silently fall back", async () => {
  const cloud = await routineInference("user", { provider: null, model: null, effort: "high" }, signal, "routine-session")
  expect(cloud.provider).toBe("supercode")
  expect(cloud.model.length).toBeGreaterThan(0)
  await expect(routineInference("user", { provider: "codex", model: null, effort: "high" }, signal, "routine-session")).rejects.toThrow("Select a model")
  await expect(routineInference("user", { provider: "unsupported", model: "model", effort: "high" }, signal, "routine-session")).rejects.toThrow("does not support")
})

test("Codex receives the selected model and effort, including independent child transports", async () => {
  const inference = await routineInference("user", { provider: "codex", model: "selected", effort: "xhigh" }, signal, "routine-session")
  expect(prepared[0]).toEqual(["selected", "xhigh", signal])
  await inference.childTransport?.(signal)
  expect(prepared).toHaveLength(2)
})

test("credential-backed routines validate connections and configured models", async () => {
  const inference = await routineInference("user", { provider: "ollama", model: "local-model", effort: "low" }, signal, "routine-session")
  expect(inference.chatTransport).toBeFunction()
  await expect(routineInference("user", { provider: "ollama", model: "missing", effort: "low" }, signal, "routine-session")).rejects.toThrow("unavailable")
  configured = false
  await expect(routineInference("user", { provider: "ollama", model: "local-model", effort: "low" }, signal, "routine-session")).rejects.toThrow("Reconnect")
})
