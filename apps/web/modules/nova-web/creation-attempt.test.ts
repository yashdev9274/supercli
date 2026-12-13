import { expect, test } from "bun:test"
import { clearCreationAttempt, creationAttempt } from "./creation-attempt"

test("ambiguous retries keep a key while payload/account/scope changes receive another", () => {
  const payload = { name: "Bot", instructions: "Research" }
  const first = creationAttempt("alice", "profile", payload)
  expect(creationAttempt("alice", "profile", payload)).toBe(first)
  expect(creationAttempt("bob", "profile", payload)).not.toBe(first)
  expect(creationAttempt("alice", "chat", payload)).not.toBe(first)
  clearCreationAttempt("alice", "profile")
  expect(creationAttempt("alice", "profile", payload)).not.toBe(first)
  expect(creationAttempt("alice", "profile", { ...payload, name: "New" })).not.toBe(first)
})
