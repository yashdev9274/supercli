import { afterEach, expect, test } from "bun:test"
import { mkdtemp, mkdir, writeFile, symlink, rm, readFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { FolderGrants } from "./folders"
const temporary: string[] = []
afterEach(async () => { for (const path of temporary.splice(0)) await rm(path, { recursive: true, force: true }) })
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "nova-grant-")); temporary.push(root)
  const project = join(root, "project"); await mkdir(project); await writeFile(join(project, "hello.txt"), "hello")
  const grants = new FolderGrants(); const grant = await grants.grant(project)
  return { root, project, grants, grant }
}
test("native grants confine reads, writes and directory enumeration", async () => {
  const { grants, grant, project } = await setup()
  expect(await grants.list(grant.id, "")).toEqual([{ name: "hello.txt", kind: "file" }])
  expect(await (await grants.read(grant.id, "hello.txt")).text()).toBe("hello")
  await grants.write(grant.id, "hello.txt", "edited")
  expect(await readFile(join(project, "hello.txt"), "utf8")).toBe("edited")
  for (const path of ["../secret", "/etc/passwd", "a/../../secret", "a\\secret"]) await expect(grants.read(grant.id, path)).rejects.toThrow()
  await expect(grants.read("unknown", "hello.txt")).rejects.toThrow()
  await grants.mkdir(grant.id, "nested")
  await grants.write(grant.id, "nested/new.txt", "new file")
  expect(await readFile(join(project, "nested/new.txt"), "utf8")).toBe("new file")
  await expect(grants.write(grant.id, "/absolute.txt", "forbidden")).rejects.toThrow()
  grants.clear()
  await expect(grants.read(grant.id, "hello.txt")).rejects.toThrow()
})
test("symlinks do not expand a native directory grant", async () => {
  const { grants, grant, project, root } = await setup()
  await writeFile(join(root, "secret"), "private")
  await symlink(join(root, "secret"), join(project, "link"))
  await expect(grants.read(grant.id, "link")).rejects.toThrow("Symlinks")
  expect(await grants.list(grant.id, "")).toEqual([{ name: "hello.txt", kind: "file" }])
})
