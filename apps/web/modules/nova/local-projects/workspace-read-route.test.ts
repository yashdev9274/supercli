import { beforeEach, expect, mock, test } from "bun:test"

let allowed = true
let pending = true
let completed = false
let expectedId = "request"
let snapshots: Array<{ toolName: string; arguments: unknown; result: unknown }> = []
mock.module("../harness/durable-store", () => ({ authorizeHarnessRun: async (userId: string, sessionId: string, runId: string) => {
  if (!allowed || userId !== "owner" || sessionId !== "thread" || runId !== "run") throw new Error("Unauthorized")
} }))
mock.module("./worktree-binding", () => ({ getLocalWorktreeBinding: async () => ({ workspaceId: "selected" }) }))
mock.module("@super/db", () => ({ default: { toolInvocation: {
  findMany: async ({ where }: { where: { arguments: { equals: string } } }) => {
    expect(where.arguments.equals).toBe("selected")
    return snapshots
  },
  findFirst: async ({ where }: { where: { id: string; arguments: { equals: string } } }) => {
    expect(where.arguments.equals).toBe("selected")
    return pending && where.id === expectedId ? { toolName: "read_file", arguments: { path: "src/main.py" } } : null
  },
  updateMany: async () => { completed = true; pending = false; return { count: 1 } },
} } }))
const { workspaceReadRoute } = await import("./workspace-read-route")
const { recentWorkspaceReadContext } = await import("./workspace-tools")
beforeEach(() => { allowed = true; pending = true; completed = false; expectedId = "request"; snapshots = [] })
const reply = (id = "request", path = "src/main.py") => new Request("https://nova.example/workspace-reads", { method: "POST", body: JSON.stringify({ runId: "run", id, result: { path, content: "print(1)", startLine: 1, totalLines: 1, nextLine: null } }) })

test("workspace replies require ownership of the active run", async () => {
  allowed = false
  expect((await workspaceReadRoute(reply(), "thread", "owner")).status).toBe(409)
  expect(completed).toBe(false)
})
test("replies must match a pending request and its requested path", async () => {
  expect((await workspaceReadRoute(reply("other"), "thread", "owner")).status).toBe(409)
  expect((await workspaceReadRoute(reply("request", "secret.txt"), "thread", "owner")).status).toBe(409)
  expect(completed).toBe(false)
  expect((await workspaceReadRoute(reply(), "thread", "owner")).status).toBe(200)
  expect(completed).toBe(true)
  expect((await workspaceReadRoute(reply(), "thread", "owner")).status).toBe(409)
})

test("prior workspace reads remain available as explicitly stale snapshots for follow-ups", async () => {
  snapshots = [{ toolName: "read_file", arguments: { workspaceId: "selected", path: "src/main.py" }, result: { content: "print(1)" } }]
  const context = await recentWorkspaceReadContext("thread", "selected")
  expect(context).toContain("src/main.py")
  expect(context).toContain("print(1)")
  expect(context).toContain("not current disk state")
  expect(context).toContain("Read files again before editing")
})
