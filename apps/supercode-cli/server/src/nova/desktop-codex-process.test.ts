import { expect, setDefaultTimeout, test } from "bun:test"
import { spawn } from "node:child_process"

import { StdioCodex } from "./codex-rpc"

setDefaultTimeout(15_000)

if (process.platform !== "win32") test("local cancellation waits for the owned process group, including a child ignoring SIGTERM", async () => {
  const source = `
    const { spawn } = require("node:child_process")
    const child = spawn(process.execPath, ["-e", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], { stdio: "ignore" })
    process.on("SIGTERM", () => {})
    let buffer = ""
    process.stdin.on("data", (chunk) => {
      buffer += chunk
      let newline
      while ((newline = buffer.indexOf("\\n")) >= 0) {
        const message = JSON.parse(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        if (message.id !== undefined) process.stdout.write(JSON.stringify({ id: message.id, result: { childPid: child.pid } }) + "\\n")
      }
    })
    setInterval(() => {}, 1000)
  `
  const child = spawn(process.execPath, ["-e", source], { stdio: ["pipe", "pipe", "pipe"], detached: true })
  const rpc = new StdioCodex(child, 5000, true)
  let exitNotifications = 0
  rpc.subscribe((message) => { if (message.method === "nova/processExited") exitNotifications++ })
  try {
    const result = await rpc.request("probe", {}) as { childPid: number }
    rpc.close()
    expect(exitNotifications).toBe(0)
    await rpc.waitForExit()
    expect(exitNotifications).toBe(1)
    expect(child.signalCode).toBe("SIGKILL")
    expect(() => process.kill(result.childPid, 0)).toThrow()
  } finally {
    rpc.close()
    if (child.pid) { try { process.kill(-child.pid, "SIGKILL") } catch { /* Fixture already exited. */ } }
  }
})
