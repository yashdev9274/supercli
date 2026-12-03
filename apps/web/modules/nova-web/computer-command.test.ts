import { expect, test } from "bun:test"
import { computerUseCommand } from "./computer-command"

test("computer use command requires an explicit task and preserves multiline instructions", () => {
  expect(computerUseCommand("ordinary chat")).toBeNull()
  expect(computerUseCommand("/computer-useful task")).toBeNull()
  expect(() => computerUseCommand("/computer-use")).toThrow("/computer-use <task>")
  expect(computerUseCommand("/computer-use inspect the browser\nthen summarize")).toEqual({ content: "inspect the browser\nthen summarize" })
})
