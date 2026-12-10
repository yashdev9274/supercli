import { expect, test } from "bun:test"

import { createLocalAgentHistory } from "./local-agent-history"
import type { TimelineMessage } from "./types"

function message(id = "message", sessionId = "session"): TimelineMessage {
  return { kind: "message", id, sessionId, surfaceId: null, sequence: 1, role: "user", content: "A local question", senderType: null, senderId: null, createdAt: "2026-12-10T00:00:00Z" }
}
function storage() {
  const rows = new Map<string, string>()
  return { getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => { rows.set(key, value) } }
}

test("local history survives a new store instance without crossing account/thread boundaries", () => {
  const disk = storage()
  const first = createLocalAgentHistory(() => disk)
  expect(first.append("alice", message())).toBe(true)
  const reloaded = createLocalAgentHistory(() => disk)
  expect(reloaded.read("alice", "session")).toEqual([message()])
  expect(reloaded.read("bob", "session")).toEqual([])
  expect(reloaded.read("alice", "other")).toEqual([])
  reloaded.append("alice", { ...message(), content: "updated" })
  expect(createLocalAgentHistory(() => disk).read("alice", "session")).toHaveLength(1)
})

test("unavailable/quota-limited storage keeps the current conversation and reports failure", () => {
  const store = createLocalAgentHistory(() => ({ getItem: () => null, setItem: () => { throw new Error("quota") } }))
  expect(store.append("alice", message())).toBe(false)
  expect(store.read("alice", "session")).toEqual([message()])
  const unavailable = createLocalAgentHistory(() => { throw new Error("storage disabled") })
  expect(unavailable.append("alice", message())).toBe(false)
  expect(unavailable.read("alice", "session")).toEqual([message()])
})

test("corrupt and cross-session persisted data cannot populate a conversation", () => {
  for (const raw of ["broken json", JSON.stringify([message("message", "other")]), JSON.stringify([{ ...message(), content: {} }])]) {
    const store = createLocalAgentHistory(() => ({ getItem: () => raw, setItem: () => {} }))
    expect(store.read("alice", "session")).toEqual([])
  }
})

test("retention keeps the most recent hundred messages without truncating content", () => {
  const disk = storage()
  const store = createLocalAgentHistory(() => disk)
  for (let i = 0; i < 110; i++) store.append("alice", message(String(i)))
  const restored = createLocalAgentHistory(() => disk).read("alice", "session")
  expect(restored).toHaveLength(100)
  expect(restored[0]?.id).toBe("10")
  expect(restored.at(-1)?.id).toBe("109")
})
