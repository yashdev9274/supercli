import { expect, test } from "bun:test"
import { LocalComputer } from "./computer"

test("computer use starts disabled and sends only bounded background window actions", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  let closed = false
  const computer = new LocalComputer(async () => ({
    computerCall: async (name, args) => { calls.push({ name, args }); return { successful: true, text: "observed", truncated: false } },
    close: async () => { closed = true },
  }))
  await expect(computer.call({ tool: "list_apps", args: {} })).rejects.toThrow("Enable")
  await computer.enable()
  await computer.call({ tool: "run_steps", args: { pid: 12, window_id: 34, steps: [{ tool: "click", args: { element_token: "snapshot:1" } }] } })
  expect(calls[0]?.args).toMatchObject({ pid: 12, window_id: 34, delivery_mode: "background", foreground_fallback: false, observe: { include_screenshot: false } })
  await expect(computer.call({ tool: "run_steps", args: { pid: 12, window_id: 34, steps: [{ tool: "click", args: { pid: 99 } }] } })).rejects.toThrow("selected window")
  expect(calls).toHaveLength(1)
  await computer.disable()
  expect(closed).toBe(true)
  expect(computer.status().enabled).toBe(false)
})

test("stop cancels startup and cannot be undone by a late connection", async () => {
  let release!: () => void
  let closed = false
  const waiting = new Promise<void>((resolve) => { release = resolve })
  const computer = new LocalComputer(async () => {
    await waiting
    return { computerCall: async () => ({ successful: true, text: "", truncated: false }), close: async () => { closed = true } }
  })
  const starting = computer.enable()
  await computer.disable()
  release()
  await expect(starting).rejects.toThrow("cancelled")
  expect(closed).toBe(true)
  expect(computer.status().enabled).toBe(false)
})

test("missing accessibility permission is reported without enabling input", async () => {
  let closed = false
  let calls = 0
  const computer = new LocalComputer(async () => ({
    computerCall: async () => { calls++; return { successful: true, text: "", truncated: false } },
    close: async () => { closed = true },
    permissions: async () => ({ accessibility: false, screenRecording: true }),
  }))
  await expect(computer.enable()).rejects.toThrow("Accessibility permission")
  expect(computer.status()).toMatchObject({ enabled: false, permissions: { accessibility: false } })
  expect(calls).toBe(0)
  expect(closed).toBe(true)
})
