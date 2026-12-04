import { expect, test } from "bun:test"
import { localAgentTurn } from "./local-agent-turn"

test("rejects unsupported providers before launching a process", async () => {
  await expect(localAgentTurn({ provider: "arbitrary-command", content: "hello" }, "/tmp", new AbortController().signal, () => {})).rejects.toThrow()
})

test("rejects an already cancelled request before launching an agent", async () => {
  const controller = new AbortController()
  controller.abort()
  await expect(localAgentTurn({ provider: "claude-code", content: "hello" }, "/tmp", controller.signal, () => {})).rejects.toThrow()
})
