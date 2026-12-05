import { expect, test } from "bun:test"
import { createBridgeEventBuffer } from "./bridge-events"

test("fragmented responses retain their answer past 10000 deltas", () => {
  const buffer = createBridgeEventBuffer()
  for (let i = 0; i < 12000; i++) buffer.push({ type: "reasoning", content: "x" })
  buffer.push({ type: "text", content: "Done" })
  buffer.push({ type: "finish", reason: "stop" })
  expect(buffer.events).toEqual([
    { type: "reasoning", content: "x".repeat(12000) },
    { type: "text", content: "Done" },
    { type: "finish", reason: "stop" },
  ])
})

test("preserves tool ordering and input objects", () => {
  const buffer = createBridgeEventBuffer()
  const part = { type: "text" as const, content: "a" }
  buffer.push(part)
  buffer.push({ type: "text", content: "b" })
  buffer.push({ type: "tool-call", toolName: "read_file", toolCallId: "1", args: {} })
  buffer.push({ type: "text", content: "c" })
  expect(part.content).toBe("a")
  expect(buffer.events.map(event => event.type)).toEqual(["text", "tool-call", "text"])
})

test("still rejects oversized encoded payloads", () => {
  const buffer = createBridgeEventBuffer()
  expect(() => buffer.push({ type: "text", content: "界".repeat(1400000) })).toThrow("bridge limits")
})
