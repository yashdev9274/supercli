import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { randomUUID } from "node:crypto"
import { DEFAULT_DESKTOP_PREFERENCES, desktopPreferenceImportSchema, desktopPreferencesSchema, type DesktopPreferences } from "@super/nova/desktop"

export function createDesktopPreferences(path = join(homedir(), ".nova", "desktop", "preferences.json")) {
  let writes: Promise<unknown> = Promise.resolve()
  const previews = new Map<string, { before: DesktopPreferences; after: DesktopPreferences; expiresAt: number }>()
  async function read() {
    try {
      const text = await readFile(path, "utf8")
      if (Buffer.byteLength(text) > 4096) throw new Error("Preferences exceed limits")
      return desktopPreferencesSchema.parse(JSON.parse(text))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ...DEFAULT_DESKTOP_PREFERENCES }
      throw new Error("Stored preferences are invalid. Restore your preferences file from backup.")
    }
  }
  async function write(destination: string, value: unknown) {
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
    const temporary = `${destination}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: "wx" })
      await rename(temporary, destination)
    } finally { await rm(temporary, { force: true }) }
  }
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const pending = writes.catch(() => {}).then(task)
    writes = pending
    return pending
  }
  return {
    async read() {
      await writes.catch(() => {})
      return read()
    },
    async save(value: unknown) {
      const preferences = desktopPreferencesSchema.parse(value)
      return enqueue(async () => { await write(path, preferences); return preferences })
    },
    async previewImport(value: unknown) {
      const { defaultModel } = desktopPreferencesSchema.pick({ defaultModel: true }).strict().parse(value)
      await writes.catch(() => {})
      const before = await read()
      const after = { ...before, defaultModel }
      for (const [id, preview] of previews) if (preview.expiresAt <= Date.now()) previews.delete(id)
      if (previews.size >= 10) throw new Error("Too many import previews")
      const id = randomUUID()
      previews.set(id, { before, after, expiresAt: Date.now() + 300_000 })
      return { id, before, after }
    },
    async applyImport(id: string) {
      return enqueue(async () => {
        const preview = previews.get(id)
        previews.delete(id)
        if (!preview || preview.expiresAt <= Date.now()) throw new Error("Import preview expired")
        if (JSON.stringify(await read()) !== JSON.stringify(preview.before)) throw new Error("Preferences changed; review a new import")
        await write(`${path}.import-backup`, { version: 1, id, before: preview.before, after: preview.after })
        await write(path, preview.after)
        return preview.after
      })
    },
    async rollbackImport() {
      return enqueue(async () => {
        const text = await readFile(`${path}.import-backup`, "utf8")
        if (Buffer.byteLength(text) > 10_000) throw new Error("Import backup exceeds limits")
        const backup = desktopPreferenceImportSchema.parse(JSON.parse(text))
        if (JSON.stringify(await read()) !== JSON.stringify(backup.after)) throw new Error("Preferences changed after import; automatic rollback would overwrite them")
        await write(path, backup.before)
        await rm(`${path}.import-backup`)
        return backup.before
      })
    },
  }
}

export const desktopPreferences = createDesktopPreferences()
