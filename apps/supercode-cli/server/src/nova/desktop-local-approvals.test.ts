import { expect, test } from "bun:test"

import { createLocalTaskApprovals } from "./desktop-local-approvals"
import { executeDesktopGraphql } from "./desktop-graphql"

test("local task confirmation binds exact input, account and workspace and is single-use", async () => {
  let token = "account-a"
  const calls: unknown[] = []
  const approvals = createLocalTaskApprovals({
    token: async () => ({ access_token: token }),
    workspace: async () => ({ id: "w1", projectId: "p1", threadId: "s1", path: "/project", sourceRef: "", baseSha: "", branch: null, mode: "current" }),
    start: async (input) => { calls.push(input); return { state: "started", runId: "run-1" } },
  })
  const input = { sessionId: "s1", content: "Inspect my code", model: "local-model" }
  const preview = await approvals.preview(input)
  expect(preview).toMatchObject({ path: "/project", content: input.content, model: input.model })
  expect(calls).toEqual([])
  token = "account-b"
  await expect(approvals.start({ previewId: preview.id })).rejects.toThrow("account changed")
  token = "account-a"
  const fresh = await approvals.preview(input)
  expect((await approvals.start({ previewId: fresh.id })).state).toBe("started")
  expect(calls).toEqual([{ ...input, execution: "local-codex" }])
  await expect(approvals.start({ previewId: fresh.id })).rejects.toThrow("expired")
  const graph = await executeDesktopGraphql({ query: 'mutation { startTurn(sessionId: "s1", content: "run", model: "local-model", execution: "local-codex") { state } }' })
  expect(graph.errors?.length).toBeGreaterThan(0)
})
