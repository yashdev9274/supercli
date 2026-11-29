import { afterEach, expect, test, setDefaultTimeout } from "bun:test"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { promises as fs } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { workspacePatchChangesSchema } from "@super/nova/workspace-patch"

import { NovaWorkspaceGit } from "./git"

const exec = promisify(execFile)
const roots: string[] = []
const git = async (path: string, ...args: string[]) => (await exec("git", ["-C", path, ...args])).stdout.trim()
setDefaultTimeout(20_000)
afterEach(async () => { await Promise.all(roots.splice(0).map((path) => fs.rm(path, { recursive: true, force: true }))) })
async function fixture(algorithm = "sha1") {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), "nova-patch-")))
  roots.push(root)
  const repo = join(root, "repo")
  const home = join(root, "home")
  await fs.mkdir(repo)
  await git(repo, "init", "-b", "main", `--object-format=${algorithm}`)
  await git(repo, "config", "user.name", "Nova test")
  await git(repo, "config", "user.email", "test@example.invalid")
  await fs.writeFile(join(repo, "a.txt"), "original\r\nno final newline")
  await fs.writeFile(join(repo, "b.txt"), "delete me\n")
  await fs.writeFile(join(repo, "empty"), "")
  await fs.writeFile(join(repo, ".gitignore"), ".env*\nignored/\n")
  await git(repo, "add", ".")
  await git(repo, "commit", "-m", "initial")
  const engine = new NovaWorkspaceGit({ roots: [repo], home })
  const project = (await engine.listProjects())[0]!
  const workspace = await engine.create({ projectId: project.id, threadId: "thread", mode: "current", sourceRef: "main" })
  return { repo, home, engine, workspace, id: workspace.id }
}

for (const algorithm of ["sha1", "sha256"]) test(`mixed patch preserves exact text and staged bytes (${algorithm})`, async () => {
  const f = await fixture(algorithm)
  await fs.writeFile(join(f.repo, "a.txt"), "staged\n")
  await git(f.repo, "add", "a.txt")
  await fs.writeFile(join(f.repo, "a.txt"), "original\r\nno final newline")
  const index = await fs.readFile(join(f.repo, ".git/index"))
  const preview = await f.engine.previewPatch(f.id, [
    { action: "update", path: "a.txt", content: "replacement\r\nstill no newline" },
    { action: "delete", path: "b.txt" },
    { action: "delete", path: "empty" },
    { action: "create", path: "new-empty", content: "" },
    { action: "create", path: 'nested/é "file".txt', content: "hello\n" },
  ])
  expect(await f.engine.applyPatch(f.id, preview.id, preview.hash)).toBe(true)
  expect(await fs.readFile(join(f.repo, "a.txt"), "utf8")).toBe("replacement\r\nstill no newline")
  expect(await fs.readFile(join(f.repo, 'nested/é "file".txt'), "utf8")).toBe("hello\n")
  expect(await fs.readFile(join(f.repo, "new-empty"), "utf8")).toBe("")
  expect(await fs.exists(join(f.repo, "b.txt"))).toBe(false)
  expect(await fs.exists(join(f.repo, "empty"))).toBe(false)
  expect(await fs.readFile(join(f.repo, ".git/index"))).toEqual(index)
  expect(await f.engine.pendingPatch(f.id)).toBeNull()
  await expect(f.engine.applyPatch(f.id, preview.id, preview.hash)).rejects.toThrow("consumed")
})

test("one stale file prevents the entire batch; changing staging invalidates review", async () => {
  const f = await fixture()
  const changes = [{ action: "update", path: "a.txt", content: "changed" }, { action: "create", path: "new", content: "new" }]
  const preview = await f.engine.previewPatch(f.id, changes)
  await fs.writeFile(join(f.repo, "a.txt"), "external edit")
  await expect(f.engine.applyPatch(f.id, preview.id, preview.hash)).rejects.toThrow("changed")
  expect(await fs.exists(join(f.repo, "new"))).toBe(false)
  const next = await f.engine.previewPatch(f.id, changes)
  await git(f.repo, "add", "a.txt")
  await expect(f.engine.applyPatch(f.id, next.id, next.hash)).rejects.toThrow("Git state changed")
  expect(await fs.readFile(join(f.repo, "a.txt"), "utf8")).toBe("external edit")
})

test("rejects aliases, secrets, symlinks, hard links, and modified review hashes", async () => {
  const f = await fixture()
  for (const path of ["../outside", ".git/config", "CON.txt", "a/../b", "a."]) expect(workspacePatchChangesSchema.safeParse([{ action: "create", path, content: "x" }]).success).toBe(false)
  expect(workspacePatchChangesSchema.safeParse([{ action: "delete", path: "A" }, { action: "delete", path: "a" }]).success).toBe(false)
  expect(workspacePatchChangesSchema.safeParse([{ action: "create", path: "large", content: "é".repeat(13_000) }]).success).toBe(false)
  for (const path of [".env", "ignored/secret"]) await expect(f.engine.previewPatch(f.id, [{ action: "create", path, content: "x" }])).rejects.toThrow("Ignored")
  await fs.symlink(join(f.repo, "a.txt"), join(f.repo, "link"))
  await expect(f.engine.previewPatch(f.id, [{ action: "update", path: "link", content: "x" }])).rejects.toThrow("Symlink")
  await fs.link(join(f.repo, "b.txt"), join(f.repo, "hard"))
  await expect(f.engine.previewPatch(f.id, [{ action: "delete", path: "hard" }])).rejects.toThrow("hard links")
  const preview = await f.engine.previewPatch(f.id, [{ action: "create", path: "new", content: "x" }])
  await expect(f.engine.applyPatch(f.id, preview.id, "forged")).rejects.toThrow("changed")
  expect(await fs.exists(join(f.repo, "new"))).toBe(false)
})

test("interrupted mutation blocks edits and publication until explicit acknowledgement without replay", async () => {
  const f = await fixture()
  const preview = await f.engine.previewPatch(f.id, [{ action: "update", path: "a.txt", content: "intended" }])
  const registry = join(f.home, ".nova/worktrees")
  const recordPath = join(registry, `patch-${preview.id}.json`)
  const record = JSON.parse(await fs.readFile(recordPath, "utf8"))
  record.state = "applying"
  await fs.writeFile(recordPath, JSON.stringify(record))
  await fs.writeFile(join(registry, `patch-active-${f.id}.json`), JSON.stringify({ id: preview.id }))
  await fs.writeFile(join(f.repo, "a.txt"), "partially changed externally")
  const restarted = new NovaWorkspaceGit({ roots: [f.repo], home: f.home })
  expect((await restarted.pendingPatch(f.id))?.paths).toEqual(["a.txt"])
  await expect(restarted.compareAndWrite(f.id, "a.txt", "partially changed externally", "x")).rejects.toThrow("interrupted")
  await expect(restarted.previewPatch(f.id, [{ action: "create", path: "new", content: "x" }])).rejects.toThrow("interrupted")
  await expect(restarted.acknowledgePatch(f.id, "wrong")).rejects.toThrow("changed")
  expect(await restarted.acknowledgePatch(f.id, preview.id)).toBe(true)
  expect(await fs.readFile(join(f.repo, "a.txt"), "utf8")).toBe("partially changed externally")
  expect(await restarted.pendingPatch(f.id)).toBeNull()
  await expect(restarted.applyPatch(f.id, preview.id, preview.hash)).rejects.toThrow("consumed")
})

test("expired snapshots cannot apply and are removed on the next review; executable mode changes invalidate review", async () => {
  const f = await fixture()
  const preview = await f.engine.previewPatch(f.id, [{ action: "create", path: "new", content: "x" }])
  const path = join(f.home, ".nova/worktrees", `patch-${preview.id}.json`)
  const record = JSON.parse(await fs.readFile(path, "utf8"))
  const { hash: _hash, ...reviewed } = record.preview
  reviewed.expiresAt = "2000-01-01T00:00:00.000Z"
  record.preview = { ...reviewed, hash: createHash("sha256").update(JSON.stringify(reviewed)).digest("hex") }
  await fs.writeFile(path, JSON.stringify(record))
  await expect(f.engine.applyPatch(f.id, preview.id, record.preview.hash)).rejects.toThrow("expired")
  const next = await f.engine.previewPatch(f.id, [{ action: "update", path: "a.txt", content: "replacement" }])
  expect(await fs.exists(path)).toBe(false)
  if (process.platform !== "win32") {
    await fs.chmod(join(f.repo, "a.txt"), 0o755)
    await expect(f.engine.applyPatch(f.id, next.id, next.hash)).rejects.toThrow("changed")
  }
  expect(await fs.exists(join(f.repo, "new"))).toBe(false)
})
