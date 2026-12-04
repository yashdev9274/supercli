import { expect, test } from "bun:test"
import { createDesktopAgentTurns } from "./local-agents"

test("desktop agents stream from a default workspace without Codex pairing or a folder dialog", async () => {
  const workspaceIds: Array<string | undefined> = []
  const service = createDesktopAgentTurns(async id => { workspaceIds.push(id); return "/nova/agent-workspace" }, async (input, cwd, signal, emit) => {
    expect(input).toEqual({ provider: "cursor-agent", content: "hello" })
    expect(cwd).toBe("/nova/agent-workspace")
    expect(signal.aborted).toBe(false)
    emit({ type: "text", content: "Hello from Cursor" })
    emit({ type: "finish", reason: "completed" })
  })
  const response = await service.run({ provider: "cursor-agent", content: "hello" }, new AbortController().signal)
  expect(response.headers.get("content-type")).toBe("application/x-ndjson")
  expect((await response.text()).trim().split("\n").map(line => JSON.parse(line))).toEqual([{ type: "text", content: "Hello from Cursor" }, { type: "finish", reason: "completed" }])
  expect(workspaceIds).toEqual([undefined])
})

test("local turns validate providers, resolve granted workspaces, and report unavailable projects", async () => {
  const service = createDesktopAgentTurns(async id => {
    expect(id).toBe("selected-workspace")
    throw new Error("Grant unavailable")
  })
  const signal = new AbortController().signal
  expect((await service.run({ provider: "arbitrary-command", content: "hello" }, signal)).status).toBe(400)
  expect((await service.run({ provider: "cursor-agent", content: "hello", cwd: "/arbitrary" }, signal)).status).toBe(400)
  expect((await service.run({ provider: "cursor-agent", content: "hello", workspaceId: "selected-workspace" }, signal)).status).toBe(409)
})

test("cancelling a desktop stream stops its agent and releases the single turn slot", async () => {
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  let cancelled = false
  const service = createDesktopAgentTurns(async () => "/nova/workspace", async (_input, _cwd, signal) => {
    entered()
    await new Promise<void>(resolve => signal.addEventListener("abort", () => { cancelled = true; resolve() }, { once: true }))
  })
  const controller = new AbortController()
  const response = await service.run({ provider: "cursor-agent", content: "hello" }, controller.signal)
  await started
  expect((await service.run({ provider: "cursor-agent", content: "second" }, controller.signal)).status).toBe(409)
  await response.body!.cancel()
  await Promise.resolve()
  expect(cancelled).toBe(true)
})
