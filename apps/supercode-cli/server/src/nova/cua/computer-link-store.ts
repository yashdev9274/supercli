import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { z } from "zod"

export const linkedComputerSchema = z.object({ publicId: z.string().uuid(), privateKey: z.string().max(4096) }).strict()
export type LinkedComputerIdentity = z.infer<typeof linkedComputerSchema>

export function computerLinkStore(home = homedir()) {
  const path = join(home, ".nova", "desktop", "linked-computer.json")
  return {
    async read(): Promise<LinkedComputerIdentity | null> {
      try { return linkedComputerSchema.parse(JSON.parse(await readFile(path, "utf8"))) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error }
    },
    async save(value: LinkedComputerIdentity): Promise<void> {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      const temporary = `${path}.new`
      await writeFile(temporary, JSON.stringify(linkedComputerSchema.parse(value)), { mode: 0o600 })
      await rename(temporary, path)
    },
  }
}

export const localComputerLink = computerLinkStore()
