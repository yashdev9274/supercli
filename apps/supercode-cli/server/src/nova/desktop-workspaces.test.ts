import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DesktopBinding } from "@super/nova/desktop"

import { createDesktopWorkspaces } from "./desktop-workspaces"
import { executeDesktopGraphql } from "./desktop-graphql"

const directories: string[] = []
setDefaultTimeout(20_000)
afterEach(async () => { await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "nova-desktop-workspace-"))
  directories.push(home)
  const root = join(home, "project")
  await mkdir(root)
  const child = Bun.spawn(["git", "init", root], { stdout: "ignore", stderr: "ignore" })
  expect(await child.exited).toBe(0)
  await writeFile(join(root, "README.md"), "# Project\nShared source")
  await writeFile(join(root, ".env"), "SECRET=never-share")
  await writeFile(join(root, ".gitignore"), "ignored.txt\n")
  await writeFile(join(root, "ignored.txt"), "ignored contents")
  let binding: DesktopBinding | null = null
  const calls: Array<{ url: string; body: unknown }> = []
  const options = {
    home,
    readToken: async () => ({ access_token: "test-token" }),
    fetcher: async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-token")
      const body = init.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url, body })
      if (body) binding = body.binding
      return Response.json({ binding })
    },
  }
  return { root, options, calls, setBinding: (value: DesktopBinding | null) => { binding = value } }
}

describe("native desktop workspaces", () => {
  test("GraphQL batch review supports creation/deletion and rejects wrong thread, account, revocation and replay", async () => {
    const { root, options } = await fixture()
    let token = "test-token"
    const workspaces = createDesktopWorkspaces({ ...options, readToken: async () => ({ access_token: token }), fetcher: async (_url, init) => {
      // Account ownership is checked by the hosted binding service in production.
      return options.fetcher(_url, { ...init, headers: { Authorization: "Bearer test-token" } })
    } })
    const project = await workspaces.grant(root)
    if (!project) throw new Error("Missing project")
    await workspaces.bind({ sessionId: "s1", projectId: project.id })
    const result = await executeDesktopGraphql({ query: "mutation($input: PatchInput!) { previewPatch(input: $input) { id diff files { path action before after } } }", variables: { input: { sessionId: "s1", changes: [{ action: "delete", path: "README.md" }, { action: "create", path: "new.txt", content: "created" }] } } }, { workspaces })
    expect(result.errors).toBeUndefined()
    const preview = (result as { data: { previewPatch: { id: string; diff: string } } }).data.previewPatch
    expect(preview.diff).toContain("deleted file mode")
    await expect(workspaces.applyPatch("s2", preview.id)).rejects.toThrow()
    token = "rotated-token"
    await expect(workspaces.applyPatch("s1", preview.id)).rejects.toThrow("account")
    token = "test-token"
    const applied = await executeDesktopGraphql({ query: "mutation($sessionId: ID!, $previewId: ID!) { applyPatch(sessionId: $sessionId, previewId: $previewId) }", variables: { sessionId: "s1", previewId: preview.id } }, { workspaces })
    expect(applied.errors).toBeUndefined()
    expect(await readFile(join(root, "new.txt"), "utf8")).toBe("created")
    await expect(readFile(join(root, "README.md"))).rejects.toThrow()
    await expect(workspaces.applyPatch("s1", preview.id)).rejects.toThrow("expired")
    const pending = await workspaces.previewPatch({ sessionId: "s1", changes: [{ action: "update", path: "new.txt", content: "later" }] })
    await workspaces.revoke(project.id)
    await expect(workspaces.applyPatch("s1", pending.id)).rejects.toThrow("Reopen")
    await workspaces.grant(root)
    await expect(workspaces.applyPatch("s1", pending.id)).rejects.toThrow("expired")
    expect(await readFile(join(root, "new.txt"), "utf8")).toBe("created")
  })

  test("reviewed edits reject stale bytes, wrong threads, symlinks and revoked roots", async () => {
    const { root, options } = await fixture()
    const workspaces = createDesktopWorkspaces(options)
    const project = await workspaces.grant(root)
    if (!project) throw new Error("Missing project")
    await workspaces.bind({ sessionId: "s1", projectId: project.id })
    const preview = await workspaces.previewEdit({ sessionId: "s1", path: "README.md", content: "reviewed" })
    await expect(workspaces.applyEdit("s2", preview.id)).rejects.toThrow()
    await writeFile(join(root, "README.md"), "external edit")
    await expect(workspaces.applyEdit("s1", preview.id)).rejects.toThrow("changed since preview")
    expect(await readFile(join(root, "README.md"), "utf8")).toBe("external edit")
    const fresh = await workspaces.previewEdit({ sessionId: "s1", path: "README.md", content: "reviewed" })
    expect(await workspaces.applyEdit("s1", fresh.id)).toBe(true)
    expect(await readFile(join(root, "README.md"), "utf8")).toBe("reviewed")
    await expect(workspaces.applyEdit("s1", fresh.id)).rejects.toThrow("expired")
    await expect(workspaces.previewEdit({ sessionId: "s1", path: ".env", content: "x" })).rejects.toThrow("not readable")
    const outside = join(options.home, "outside.txt")
    await writeFile(outside, "private")
    await symlink(outside, join(root, "link.txt"))
    await expect(workspaces.read("s1", "link.txt")).rejects.toThrow("Symlink")
    await workspaces.revoke(project.id)
    await expect(workspaces.read("s1", "README.md")).rejects.toThrow("Reopen")
    expect(await readFile(outside, "utf8")).toBe("private")
  })

  test("binds an explicitly selected worktree and resumes it only after regrant", async () => {
    const { root, options } = await fixture()
    for (const args of [["add", "README.md", ".gitignore"], ["-c", "user.name=Nova Test", "-c", "user.email=test@example.invalid", "commit", "-m", "initial"]]) {
      const child = Bun.spawn(["git", "-C", root, ...args], { stdout: "ignore", stderr: "ignore" })
      expect(await child.exited).toBe(0)
    }
    const workspaces = createDesktopWorkspaces(options)
    const project = await workspaces.grant(root)
    if (!project) throw new Error("Missing project")
    const branch = (await workspaces.branches(project.id)).find((branch) => branch.current)
    const workspace = await workspaces.bind({ sessionId: "s1", projectId: project.id, mode: "worktree", sourceRef: branch?.ref, newBranch: "feature/desktop-test" })
    expect(workspace?.mode).toBe("worktree")
    expect(workspace?.path).not.toBe(root)
    expect(workspace?.branch).toBe("feature/desktop-test")
    const restarted = createDesktopWorkspaces(options)
    await expect(restarted.inspect("s1")).rejects.toThrow("Reopen")
    await restarted.grant(root)
    expect((await restarted.inspect("s1"))?.workspaceId).toBe(workspace?.workspaceId)
    expect(await readFile(join(root, "README.md"), "utf8")).toContain("Shared source")
  })

  test("non-Git initialization requires a granted project and creates no commit", async () => {
    const { options } = await fixture()
    const directory = join(options.home, "plain")
    await mkdir(directory)
    const workspaces = createDesktopWorkspaces(options)
    await expect(workspaces.initialize("forged")).rejects.toThrow("grant access")
    const project = await workspaces.grant(directory)
    if (!project) throw new Error("Missing project")
    expect(project.isGit).toBe(false)
    expect((await workspaces.initialize(project.id)).isGit).toBe(true)
    expect(await workspaces.branches(project.id)).toEqual([])
  })

  test("requires a native root grant, binds a thread, and packs only readable sources", async () => {
    const { root, options, calls } = await fixture()
    const workspaces = createDesktopWorkspaces(options)
    expect(await workspaces.projects()).toEqual([])
    const project = await workspaces.grant(root)
    if (!project) throw new Error("Missing project")
    const workspace = await workspaces.bind({ sessionId: "s1", projectId: project.id })
    expect(workspace?.mode).toBe("current")
    const prepared = await workspaces.prepare("s1", "Explain README")
    expect(prepared.localWorktree?.paths).toContain("README.md")
    expect(prepared.localWorktree?.paths).not.toContain(".env")
    expect(prepared.localWorktree?.paths).not.toContain("ignored.txt")
    expect(prepared.localAttachments).toEqual([])
    expect(await workspaces.agentRead("s1", workspace!.workspaceId, "README.md")).toContain("Shared source")
    expect(await workspaces.agentFiles("s1", workspace!.workspaceId)).toContain("README.md")
    await expect(workspaces.agentRead("s1", "another-workspace", "README.md")).rejects.toThrow("Workspace identity changed")
    expect(JSON.stringify(prepared)).not.toContain("never-share")
    expect(calls.find((call) => call.body)?.body).toEqual({ binding: { workspaceId: workspace?.workspaceId, projectId: project.id, sourceRef: "", baseSha: "", mode: "current" } })
    expect(JSON.stringify(calls)).not.toContain(root)
    expect((await workspaces.inspect("s1"))?.files.some((file) => file.path === "README.md")).toBe(true)
  })

  test("restart requires regranting the original root and never falls back to cloud", async () => {
    const { root, options } = await fixture()
    const first = createDesktopWorkspaces(options)
    const project = await first.grant(root)
    if (!project) throw new Error("Missing project")
    await first.bind({ sessionId: "s1", projectId: project.id })
    const restarted = createDesktopWorkspaces(options)
    await expect(restarted.prepare("s1", "Hello")).rejects.toThrow("Reopen this thread")
    await restarted.grant(root)
    expect((await restarted.prepare("s1", "Hello")).localWorktree).toBeDefined()
  })

  test("inspection reports truncated diffs without dropping changed-file metadata", async () => {
    const { root, options } = await fixture()
    const workspaces = createDesktopWorkspaces(options)
    const project = await workspaces.grant(root)
    if (!project) throw new Error("Missing project")
    await workspaces.bind({ sessionId: "s1", projectId: project.id })
    expect((await workspaces.inspect("s1"))?.diffTruncated).toBe(false)

    await writeFile(join(root, "large.txt"), "a".repeat(110_000))
    const inspected = await workspaces.inspect("s1")
    expect(inspected?.diff).toHaveLength(100_000)
    expect(inspected?.diffTruncated).toBe(true)
    expect(inspected?.paths).toContain("large.txt")
    expect(inspected?.files).toContainEqual({ path: "large.txt", status: "??" })
    expect(inspected?.paths).not.toContain(".env")
    expect(inspected?.diff).not.toContain("never-share")
  })

  test("rejects forged project IDs and mismatched hosted bindings", async () => {
    const { root, options, setBinding } = await fixture()
    const workspaces = createDesktopWorkspaces(options)
    await expect(workspaces.bind({ sessionId: "s1", projectId: "forged" })).rejects.toThrow("initialized Git project")
    const project = await workspaces.grant(root)
    if (!project) throw new Error("Missing project")
    const workspace = await workspaces.bind({ sessionId: "s1", projectId: project.id })
    if (!workspace) throw new Error("Missing workspace")
    setBinding({ workspaceId: "different", projectId: workspace.projectId, sourceRef: workspace.sourceRef, baseSha: workspace.baseSha, mode: workspace.mode })
    await expect(workspaces.prepare("s1", "Hello")).rejects.toThrow("Cloud fallback is disabled")
  })

  test("unavailable hosted binding checks fail closed even for cloud threads", async () => {
    const workspaces = createDesktopWorkspaces({ readToken: async () => null })
    await expect(workspaces.prepare("s1", "Hello")).rejects.toThrow("Could not verify")
  })
})
