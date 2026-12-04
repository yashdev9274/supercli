import { expect, test } from "bun:test"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { cursorFailureMessage, localCursorTurn, parseCursorEvent } from "./local-cursor"

test("Cursor events expose assistant text without tool payloads or repeated result text", () => {
  expect(parseCursorEvent(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Done" }, { type: "tool_use", input: "private" }] } }))).toEqual({ text: "Done" })
  expect(parseCursorEvent('{"type":"result","subtype":"success","result":"Done"}')).toEqual({ result: "Done" })
  expect(parseCursorEvent('{"type":"tool_call","input":"private"}')).toEqual({})
  expect(parseCursorEvent('{"type":"result","is_error":true}')).toEqual({ failed: true })
  expect(cursorFailureMessage("unauthorized: private-token")).toContain("cursor-agent login")
  expect(cursorFailureMessage("permission denied: private-path")).not.toContain("private-path")
})

async function fixture(script: string, run: (executable: string, cwd: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), "nova-cursor-"))
  try {
    const executable = join(directory, "cursor-agent")
    await writeFile(executable, `#!/bin/sh\n${script}\n`)
    await chmod(executable, 0o755)
    await run(executable, directory)
  } finally { await rm(directory, { recursive: true, force: true }) }
}

test("local Cursor runs in the selected workspace with coding enabled and deduplicated output", async () => {
  await fixture(`printf '%s\\n' "$@" > args.txt
printf '%s\\n' '{"type":"system","api_key":"never-forward"}' '{"type":"assistant","message":{"content":[{"type":"text","text":"Updated file"}]}}'
printf '%s' '{"type":"result","subtype":"success","result":"Updated file"}'`, async (executable, cwd) => {
    const events: unknown[] = []
    await localCursorTurn("-prompt with spaces", cwd, new AbortController().signal, (event) => events.push(event), { executable })
    expect((await readFile(join(cwd, "args.txt"), "utf8")).split("\n")).toEqual(["--print", "--output-format", "stream-json", "--", "-prompt with spaces", ""])
    expect(events).toEqual([{ type: "text", content: "Updated file" }, { type: "finish", reason: "completed" }])
  })
})

test("Cursor login failures return actionable messages without forwarding stderr secrets", async () => {
  await fixture("printf '%s' 'Authentication required: secret-token' >&2\nexit 1", async (executable, cwd) => {
    const events: unknown[] = []
    await localCursorTurn("hello", cwd, new AbortController().signal, (event) => events.push(event), { executable })
    expect(events).toEqual([{ type: "finish", reason: "failed", message: cursorFailureMessage("authentication") }])
  })
})

test("Cursor error result fails even when the CLI exits zero", async () => {
  await fixture(`printf '%s\\n' '{"type":"result","subtype":"error","is_error":true,"result":"quota exceeded"}'`, async (executable, cwd) => {
    const events: unknown[] = []
    await localCursorTurn("hello", cwd, new AbortController().signal, (event) => events.push(event), { executable })
    expect(events).toEqual([{ type: "finish", reason: "failed", message: cursorFailureMessage("quota") }])
  })
})

test("Cursor cancellation terminates a running process", async () => {
  await fixture(`printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"Working"}]}}'
sleep 30`, async (executable, cwd) => {
    const controller = new AbortController()
    const events: unknown[] = []
    await localCursorTurn("hello", cwd, controller.signal, (event) => { events.push(event); if (event.type === "text") controller.abort() }, { executable })
    expect(events.at(-1)).toEqual({ type: "finish", reason: "interrupted" })
  })
})

test("Cursor malformed output and timeouts fail with bounded messages", async () => {
  for (const script of ["printf 'not-json\\n'", "sleep 30"]) {
    await fixture(script, async (executable, cwd) => {
      const events: Array<{ type: string; reason?: string; message?: string }> = []
      await localCursorTurn("hello", cwd, new AbortController().signal, (event) => events.push(event), { executable, timeoutMs: 100 })
      expect(events.at(-1)).toMatchObject({ type: "finish", reason: "failed" })
      expect(events.at(-1)?.message).toBeTruthy()
    })
  }
})
