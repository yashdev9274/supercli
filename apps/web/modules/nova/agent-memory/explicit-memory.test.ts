import { expect, test } from "bun:test"

import { explicitAgentMemory } from "./explicit-memory"

test("extracts explicit save requests without storing the command", () => {
  for (const prefix of ["remember this:", "Remember that", "please save this,", " keep this in mind -"]) {
    expect(explicitAgentMemory(`${prefix} Prefer concise replies`)).toBe("Prefer concise replies")
  }
})

test("does not promote discussion of memory or empty requests", () => {
  for (const content of ["What does remember this mean?", "remember this", "save this:", "remember thisword", ""]) {
    expect(explicitAgentMemory(content)).toBeNull()
  }
  expect(explicitAgentMemory(`save this: ${"x".repeat(5000)}`)?.length).toBe(4000)
})
