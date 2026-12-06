import { expect, test } from "bun:test"
import { EARLIER_CONTEXT_MAX_CHARS, buildEarlierContextDigest } from "./compaction"

test("digest is chronological, capped, and newest-biased", () => {
  const messages = Array.from({ length: 80 }, (_, index) => ({
    sequence: index + 1,
    role: index % 2 ? "assistant" : "user",
    content: `message ${index + 1}`,
  }))
  const digest = buildEarlierContextDigest({ messages, activities: [] })!
  expect(digest).toContain("<earlier_context>")
  expect(digest).toContain("Treat this as background")
  const lines = digest.split("\n").filter((line) => line.startsWith("- [seq"))
  expect(lines.length).toBeGreaterThan(0)
  expect(lines.length * 60).toBeLessThanOrEqual(EARLIER_CONTEXT_MAX_CHARS + 400)
  // Newest entries survive the cap: the last line references a high sequence.
  expect(lines.at(-1)).toContain("seq 80")
  const sequences = lines.map((line) => Number(line.match(/seq (\d+)/)?.[1]))
  expect(sequences).toEqual([...sequences].sort((a, b) => a - b))
})

test("response activities surface as assistant lines and empty input yields null", () => {
  expect(buildEarlierContextDigest({ messages: [], activities: [] })).toBeNull()
  const digest = buildEarlierContextDigest({
    messages: [],
    activities: [
      { sequence: 3, type: "response", title: "Nova", body: "Done — patched the retry logic." },
      { sequence: 2, type: "plan", title: "Plan", body: "Inspect then edit" },
    ],
  })!
  expect(digest).toContain("ASSISTANT: Done — patched the retry logic.")
  expect(digest).toContain("ACTIVITY plan: Plan: Inspect then edit")
  expect(digest.indexOf("seq 2")).toBeLessThan(digest.indexOf("seq 3"))
})
