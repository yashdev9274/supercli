import { expect, test } from "bun:test"
import { serveWorkspaceReads } from "./workspace-reader"

test("serves arbitrary project paths on demand without packing or ranking", async () => {
  const controller = new AbortController()
  const reads: string[] = []
  const replies: unknown[] = []
  const paths = ["backend/payments/invoice.py", "frontend/orders/view.vue", "lib/main.rs"]
  await serveWorkspaceReads({
    sessionId: "thread", workspaceId: "workspace", runId: () => "run", signal: controller.signal,
    files: async () => paths,
    read: async (path) => { reads.push(path); return "actual project content" },
    request: async (path, init) => {
      expect(path).toStartWith("/sessions/thread/workspace-reads")
      if (init?.method !== "POST") return Response.json({ requests: [
        { id: "list", toolName: "list_files", arguments: { workspaceId: "workspace" } },
        { id: "read", toolName: "read_file", arguments: { workspaceId: "workspace", path: paths[1] } },
      ] })
      replies.push(JSON.parse(String(init.body)))
      if (replies.length === 2) controller.abort()
      return Response.json({ ok: true })
    },
  })
  expect(reads).toEqual(["frontend/orders/view.vue"])
  expect(replies).toEqual([
    { runId: "run", id: "list", result: { paths, totalPaths: 3, nextOffset: null } },
    { runId: "run", id: "read", result: { path: paths[1], content: "actual project content", startLine: 1, totalLines: 1, nextLine: null } },
  ])
})

test("never reads a request for a different workspace", async () => {
  const controller = new AbortController()
  let reads = 0
  await serveWorkspaceReads({
    sessionId: "thread", workspaceId: "selected", runId: () => "run", signal: controller.signal,
    files: async () => { reads++; return [] }, read: async () => { reads++; return "" },
    request: async () => {
      controller.abort()
      return Response.json({ requests: [{ id: "wrong", toolName: "read_file", arguments: { workspaceId: "other", path: "secret.txt" } }] })
    },
  })
  expect(reads).toBe(0)
})

test("pages file contents without silently truncating the remainder", async () => {
  const controller = new AbortController()
  const source = Array.from({ length: 250 }, (_, index) => `line ${index + 1}`).join("\n")
  const chunks: string[] = []
  let startLine = 1
  await serveWorkspaceReads({
    sessionId: "thread", workspaceId: "selected", runId: () => "run", signal: controller.signal,
    files: async () => [], read: async () => source,
    request: async (_path, init) => {
      if (init?.method !== "POST") return Response.json({ requests: [{ id: "read", toolName: "read_file", arguments: { workspaceId: "selected", path: "app.py", startLine, maxLines: 200 } }] })
      const { result } = JSON.parse(String(init.body))
      chunks.push(result.content)
      if (result.nextLine === null) controller.abort()
      else startLine = result.nextLine
      return Response.json({ ok: true })
    },
  })
  expect(chunks).toHaveLength(2)
  expect(chunks.join("\n")).toBe(source)
})
