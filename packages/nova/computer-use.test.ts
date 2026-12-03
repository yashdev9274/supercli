import { expect, test } from "bun:test"
import { computerCallSchema, serveComputerCalls } from "./computer-use"

test("computer calls require an exact window and cannot invoke arbitrary driver tools", () => {
  expect(computerCallSchema.safeParse({ tool: "run_script", args: { script: "anything" } }).success).toBe(false)
  expect(computerCallSchema.safeParse({ tool: "run_steps", args: { steps: [{ tool: "click", args: {} }] } }).success).toBe(false)
})

test("an uncertain reply never replays a computer action", async () => {
  const controller = new AbortController()
  let actions = 0
  let polls = 0
  const row = { id: "one", arguments: { tool: "run_steps", args: { pid: 1, window_id: 2, steps: [{ tool: "click", args: { element_token: "snapshot:1" } }] } } }
  await serveComputerCalls({
    sessionId: "session", runId: () => "run", signal: controller.signal,
    call: async () => { actions++; return { successful: true, text: "done", truncated: false } },
    request: async (_path, init) => {
      if (init?.method === "POST") throw new Error("Completion response lost")
      polls++
      if (polls === 3) controller.abort()
      return Response.json({ requests: [row] })
    },
  })
  expect(actions).toBe(1)
})
