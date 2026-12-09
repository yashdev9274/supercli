import { randomUUID } from "node:crypto"
import { lstat, readdir, realpath, readFile, writeFile, mkdir, rename } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path"
import { z } from "zod"

const savedGrantsSchema = z.array(z.tuple([z.string().uuid(), z.string().min(1)]))

/** Grants originate exclusively from the native picker, never from a remote path. */
export class FolderGrants {
  private roots = new Map<string, string>()
  constructor(private storagePath?: string) {}
  async restore() {
    if (!this.storagePath) return
    try {
      const saved = savedGrantsSchema.parse(JSON.parse(await readFile(this.storagePath, "utf8")))
      for (const [id, root] of saved) {
        try {
          const stat = await lstat(root)
          if (isAbsolute(root) && stat.isDirectory() && !stat.isSymbolicLink() && await realpath(root) === root) this.roots.set(id, root)
        } catch {
          // A removed or moved folder must be selected again.
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }
  private async persist() {
    if (!this.storagePath) return
    await mkdir(dirname(this.storagePath), { recursive: true, mode: 0o700 })
    const temporary = `${this.storagePath}.${randomUUID()}.tmp`
    await writeFile(temporary, JSON.stringify([...this.roots]), { mode: 0o600 })
    await rename(temporary, this.storagePath)
  }
  async grant(path: string) {
    if (!isAbsolute(path) || !(await lstat(path)).isDirectory() || (await lstat(path)).isSymbolicLink()) throw new Error("Choose a directory")
    const root = await realpath(path)
    const existing = [...this.roots].find(([, value]) => value === root)
    const id = existing?.[0] ?? randomUUID()
    this.roots.set(id, root)
    await this.persist()
    return { id, name: basename(root), root }
  }
  paths() { return [...this.roots.values()] }
  root(id: string) {
    const root = this.roots.get(id)
    if (!root) throw new Error("Unknown folder grant")
    return root
  }
  async clear() { this.roots.clear(); await this.persist() }
  private async resolve(id: string, path: string) {
    const root = this.roots.get(id)
    if (!root || typeof path !== "string" || path.length > 4096 || path.includes("\\") || path.includes("\0") || isAbsolute(path) || path.split("/").some(p => p === ".." || p === ".")) throw new Error("Invalid folder path")
    const full = join(root, path)
    const rel = relative(root, full)
    if (rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) throw new Error("Invalid folder path")
    let current = root
    for (const part of path.split("/").filter(Boolean)) {
      current = join(current, part)
      if ((await lstat(current)).isSymbolicLink()) throw new Error("Symlinks are not permitted")
    }
    if (await realpath(root) !== root) throw new Error("Folder grant changed")
    return full
  }
  async list(id: string, path: string) {
    const entries = await readdir(await this.resolve(id, path), { withFileTypes: true })
    if (entries.length > 10000) throw new Error("Directory is too large")
    return entries.filter(e => !e.isSymbolicLink() && (e.isFile() || e.isDirectory())).map(e => ({ name: e.name, kind: e.isDirectory() ? "directory" : "file" }))
  }
  async read(id: string, path: string) {
    const full = await this.resolve(id, path)
    if ((await lstat(full)).size > 10 * 1024 * 1024) throw new Error("File is too large")
    return new Response(await readFile(full))
  }
  private async writablePath(id: string, path: string) {
    if (typeof path !== "string" || !path || path.length > 4096 || isAbsolute(path)) throw new Error("Invalid file path")
    const parts = path.split("/")
    const name = parts.pop()
    if (!name || name === "." || name === ".." || name.includes("\\") || name.includes("\0")) throw new Error("Invalid file path")
    const parent = await this.resolve(id, parts.join("/"))
    const full = join(parent, name)
    try { if ((await lstat(full)).isSymbolicLink()) throw new Error("Symlinks are not permitted") }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error }
    return full
  }
  async mkdir(id: string, path: string) {
    const full = await this.writablePath(id, path)
    try { await mkdir(full) } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !(await lstat(full)).isDirectory()) throw error }
  }
  async write(id: string, path: string, content: string) {
    if (typeof content !== "string" || Buffer.byteLength(content) > 2 * 1024 * 1024) throw new Error("File is too large")
    await writeFile(await this.writablePath(id, path), content)
  }
}
