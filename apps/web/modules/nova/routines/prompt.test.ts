import { expect, test } from "bun:test"

import { routineMessages } from "./prompt"

test("scheduled inference receives standing instructions separately from its task", () => {
  const messages = routineMessages({ name: "Reviewer", instructions: "Cite evidence and prefer short reports." }, "Review today's changes")
  expect(messages[0]?.role).toBe("system")
  expect(messages[0]?.content).toContain("Reviewer")
  expect(messages[0]?.content).toContain("Cite evidence and prefer short reports.")
  expect(messages[1]).toEqual({ role: "user", content: "Review today's changes" })
})
