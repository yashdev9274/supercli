import { expect, test } from "bun:test"
import { parseOpenCodeModels } from "./local-opencode"

test("normalizes CLI catalogs without exposing headers or account metadata", () => {
  const model = { id: "free", providerID: "opencode", name: "Free model", cost: { input: 0, output: 0 }, headers: { Authorization: "private" }, options: { apiKey: "private" } }
  const result = parseOpenCodeModels(`opencode/free\n${JSON.stringify(model, null, 2)}\nopencode/paid\n${JSON.stringify({ ...model, id: "paid", cost: { input: 1, output: 2 } }, null, 2)}\n`)
  expect(result).toEqual([{ id: "opencode/free", provider: "opencode", label: "Free model", free: true }, { id: "opencode/paid", provider: "opencode", label: "Free model", free: false }])
  expect(JSON.stringify(result)).not.toContain("private")
})

test("does not infer free pricing from missing costs or include deprecated models", () => {
  expect(parseOpenCodeModels('opencode/unknown\n{"id":"unknown","providerID":"opencode"}\nopencode/old\n{"id":"old","providerID":"opencode","status":"deprecated"}')).toEqual([{ id: "opencode/unknown", provider: "opencode", label: "unknown", free: false }])
})

test("reports protocol errors without leaking raw response headers", async () => {
  const { parseOpenCodeEvent } = await import("./local-opencode")
  expect(parseOpenCodeEvent(JSON.stringify({ type: "error", error: { data: { message: "This API key has expired", responseHeaders: { authorization: "private" } } } }))).toEqual({ error: "OpenCode API key expired. Create a replacement key in OpenCode Console and update your local OpenCode connection." })
  expect(parseOpenCodeEvent('{"type":"text","part":{"text":"hello"}}')).toEqual({ text: "hello" })
})
