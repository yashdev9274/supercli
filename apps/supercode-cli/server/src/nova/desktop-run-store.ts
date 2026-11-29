import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { DESKTOP_RUN_STATUSES } from "@super/nova/desktop"

export const desktopEventSchema = z.object({
  type: z.enum(["text", "status", "error", "finish"]),
  content: z.string().max(100_000).optional(),
  message: z.string().max(20_000).optional(),
  phase: z.string().max(128).optional(),
  reason: z.string().max(128).optional(),
}).strict()
export type DesktopEvent = z.infer<typeof desktopEventSchema>
const runContentSchema = z.object({
  id: z.string().uuid(),
  owner: z.string().regex(/^[a-f0-9]{64}$/),
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  prompt: z.string().max(20_000),
  model: z.string().max(128),
  execution: z.enum(["cloud", "local-codex"]).default("cloud"),
  hostedRunId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  status: z.enum(DESKTOP_RUN_STATUSES),
  events: z.array(desktopEventSchema).max(10_002),
  created: z.number().finite(),
}).strict()
const legacyRunSchema = runContentSchema.extend({ version: z.literal(1) }).strict()
const currentRunSchema = runContentSchema.extend({ version: z.literal(2), ownerKind: z.literal("account") }).strict()
const storedRunSchema = z.discriminatedUnion("version", [legacyRunSchema, currentRunSchema])
export type StoredDesktopRun = z.infer<typeof storedRunSchema>
export type DesktopRunStore = { load(): Promise<StoredDesktopRun[]>; save(run: StoredDesktopRun): Promise<void>; remove(id: string): Promise<void> }
export const DESKTOP_RUN_RETENTION_MS = 7 * 86_400_000

/** Versioned snapshots contain conversation text, never credentials or source packs. */
export function createDesktopRunStore(directory: string): DesktopRunStore {
  return {
    async load() {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const entries = await readdir(directory)
      if (entries.length > 500) throw new Error("Desktop run storage exceeds limits; archive older run files")
      const runs: StoredDesktopRun[] = []
      for (const entry of entries) {
        if (!/^[a-f0-9-]{36}\.json$/.test(entry)) continue
        const text = await readFile(join(directory, entry), "utf8")
        if (Buffer.byteLength(text) > 3_000_000) throw new Error("Desktop run storage is too large")
        const run = storedRunSchema.parse(JSON.parse(text))
        if (entry !== `${run.id}.json`) throw new Error("Desktop run identity does not match its file")
        if (Date.now() - run.created > DESKTOP_RUN_RETENTION_MS) {
          await rm(join(directory, entry))
          continue
        }
        runs.push(run)
      }
      return runs
    },
    async save(value) {
      const run = storedRunSchema.parse(value)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const destination = join(directory, `${run.id}.json`)
      const temporary = `${destination}.${randomUUID()}.tmp`
      try {
        await writeFile(temporary, JSON.stringify(run), { mode: 0o600, flag: "wx" })
        await rename(temporary, destination)
      } finally { await rm(temporary, { force: true }) }
    },
    async remove(id) {
      if (!z.string().uuid().safeParse(id).success) throw new Error("Invalid run identity")
      await rm(join(directory, `${id}.json`), { force: true })
    },
  }
}
