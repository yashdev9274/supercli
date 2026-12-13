import { expect, test } from "bun:test"
import { providerHandoffContext } from "./continuity"
import { TURN_CONTEXT_MAX_CHARS } from "../harness/compaction"

test("provider handoff retains identity, canonical history and workspace without treating old actions as tasks", () => {
  const note = providerHandoffContext({
    sessionId: "public-thread", identity: "You are Researcher. Cite evidence.",
    workspace: "Workspace: repo at commit abc", history: [
      { role: "user", content: "Post the report" },
      { role: "assistant", content: "Posted report with receipt 123" },
    ],
  })
  expect(note).toContain("Researcher. Cite evidence.")
  expect(note).toContain("public-thread")
  expect(note).toContain("Workspace: repo at commit abc")
  expect(note).toContain("receipt 123")
  expect(note).toContain("Never repeat a completed external action")
  expect(note).toContain("hidden state are not transferred")
})

test("handoff bounds history and preserves newest messages", () => {
  const note = providerHandoffContext({ sessionId: "thread", identity: "Agent", workspace: null, history: [
    { role: "user", content: "x".repeat(TURN_CONTEXT_MAX_CHARS * 2) },
    { role: "assistant", content: "Latest verified result" },
  ] })
  expect(note).toContain("Latest verified result")
  expect(note.length).toBeLessThan(TURN_CONTEXT_MAX_CHARS + 1500)
  expect(note).toContain("No local workspace or desktop is attached")
})
