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

test("local agents report empty and failed exits instead of silent success", async () => {
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  const directory = await mkdtemp(join(tmpdir(), "agent-exit-"))
  const previous = process.env.PATH
  try {
    process.env.PATH = `${directory}:${previous}`
    for (const [script, reason, message] of [
      ["exit 0", "failed", "no answer"],
      ["exit 2", "failed", "unsuccessfully"],
      ["echo answer", "completed", undefined],
    ] as const) {
      await writeFile(join(directory, "claude"), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
      const events: any[] = []
      await localAgentTurn({ provider: "claude-code", content: "hello" }, directory, new AbortController().signal, event => events.push(event))
      expect(events.at(-1).reason).toBe(reason)
      if (message) expect(events.at(-1).message).toContain(message)
    }
  } finally {
    if (previous === undefined) delete process.env.PATH
    else process.env.PATH = previous
    await rm(directory, { recursive: true, force: true })
  }
})
