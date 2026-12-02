import { expect, test } from "bun:test"
import { BridgeService } from "./service"
import { BRIDGE_VERSION, type BridgeStart } from "./protocol"

const input: BridgeStart = { version: BRIDGE_VERSION, mode: "agent", budget: 3, messages: [{ role: "user", content: "Read fixture" }], tools: [{ type: "function", function: { name: "read_file", description: "Read fixture", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }, access: "read" }] }

test("isolated worker invokes original harness with paired tool continuation and single-use owner-bound replies", async () => {
  const service = new BridgeService()
  let round = 0
  const events: Record<string, unknown>[] = []
  let run: ReturnType<BridgeService["start"]>
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { run.close(); reject(new Error("Worker timed out")) }, 10_000)
    run = service.start("owner", input, (event) => {
      events.push(event)
      if (event.type !== "handoff") return
      const payload = event.payload as Record<string, unknown>
      let value: unknown
      if (event.kind === "inference") {
        if (round++ === 0) value = [{ type: "tool-call", toolName: "read_file", toolCallId: "read", args: { path: "fixture" } }, { type: "finish", reason: "tool_calls" }]
        else {
          expect(JSON.stringify(payload.messages)).toContain("fixture content")
          expect(JSON.stringify(payload.messages)).toContain("0_read")
          value = [{ type: "text", content: "Fixture inspected." }, { type: "finish", reason: "stop", usage: { inputTokens: 5, outputTokens: 3 } }]
        }
      } else value = { success: true, data: { content: "fixture content" } }
      expect(service.reply("wrong-owner", run.id, String(event.id), String(event.hash), value)).toBe(false)
      expect(service.reply("owner", run.id, String(event.id), "wrong-hash", value)).toBe(false)
      expect(service.reply("owner", run.id, String(event.id), String(event.hash), value)).toBe(true)
      expect(service.reply("owner", run.id, String(event.id), String(event.hash), value)).toBe(false)
    }, () => { clearTimeout(timeout); resolve() })
  })
  expect(events.filter((event) => event.type === "error")).toEqual([])
  expect(events.filter((event) => event.type === "finish")).toHaveLength(1)
  expect(events.some((event) => event.type === "tool-result" && event.status === "completed")).toBe(true)
  expect(events.filter((event) => event.type === "text").map((event) => event.content).join("")).toBe("Fixture inspected.")
})

async function lookupFixture(batchSize: number) {
  const service = new BridgeService()
  const requests: Record<string, unknown>[] = []
  const events: Record<string, unknown>[] = []
  let toolsExecuted = 0
  let run: ReturnType<BridgeService["start"]>
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => { run.close(); reject(new Error("Lookup worker timed out")) }, 10_000)
    run = service.start("owner", {
      ...input, budget: 30, mode: "agent",
      messages: [{ role: "user", content: "web search about concentrateai llm provider" }],
      tools: [{ type: "function", function: { name: "exa_search", description: "Search the web", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }, access: "read" }],
    }, (event) => {
      events.push(event)
      if (event.type !== "handoff") return
      const payload = event.payload as Record<string, unknown>
      let value: unknown
      if (event.kind === "inference") {
        requests.push(payload)
        value = (payload.tools as unknown[]).length
          ? [...Array.from({ length: batchSize }, (_, index) => ({ type: "tool-call", toolName: "exa_search", toolCallId: `call-${index}`, args: { query: `lookup-${requests.length}-${index}` } })), { type: "finish", reason: "tool_calls" }]
          : [{ type: "text", content: "Here are the supported findings. Further details were not verified." }, { type: "finish", reason: "stop" }]
      } else {
        toolsExecuted++
        value = { successful: true, results: [{ title: "Official source", url: "https://example.com", snippet: "Fixture evidence" }] }
      }
      service.reply("owner", run.id, String(event.id), String(event.hash), value)
    }, () => { clearTimeout(timeout); resolve() })
  })
  return { requests, events, toolsExecuted }
}

test("routine research answers after two tool rounds instead of consuming thirty steps", async () => {
  const { requests, events, toolsExecuted } = await lookupFixture(1)
  expect(requests).toHaveLength(3)
  expect(toolsExecuted).toBe(2)
  expect(requests.at(-1)?.tools).toEqual([])
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain("Finish now using the evidence")
  expect(events.some((event) => event.type === "text")).toBe(true)
  expect(events.filter((event) => event.type === "error")).toEqual([])
})

test("oversized research batches execute at most four tools and still finish with an answer", async () => {
  const { requests, events, toolsExecuted } = await lookupFixture(6)
  expect(toolsExecuted).toBe(4)
  expect(requests).toHaveLength(2)
  expect(requests.at(-1)?.tools).toEqual([])
  expect(events.filter((event) => event.type === "finish")).toHaveLength(1)
  expect(events.filter((event) => event.type === "error")).toEqual([])
})
