import { afterEach, expect, test } from "bun:test"
import { createHash, randomUUID } from "node:crypto"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createDesktopRunStore, DESKTOP_RUN_RETENTION_MS } from "./desktop-run-store"
import { createDesktopTurns } from "./desktop-turns"
import { createDesktopPreferences } from "./desktop-preferences"
import { DEFAULT_DESKTOP_PREFERENCES } from "@super/nova/desktop"
import { CodexShutdownError } from "./codex-rpc"

const directories: string[] = []
afterEach(async () => { await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))) })
async function directory() { const path = await mkdtemp(join(tmpdir(), "nova-recovery-")); directories.push(path); return path }
const owner = createHash("sha256").update("token-a").digest("hex")
const identity = async () => ({ issuer: "https://auth.example", subject: "account-a" })

async function finished(turns: ReturnType<typeof createDesktopTurns>, id: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const page = await turns.read(id, 0)
    if (page.done) return page
    await Bun.sleep(5)
  }
  throw new Error("Run did not reach a terminal state")
}

test("account-owned journals survive token rotation and service restart without admitting another account", async () => {
  const store = createDesktopRunStore(await directory())
  const turns = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "old-token" }), executeLocal: async (_input, emit) => {
    emit({ type: "status", phase: "tool-result", message: "Command: git status\ncompleted · exit 0" })
    emit({ type: "text", content: "retained local result" })
    emit({ type: "finish", reason: "completed" })
  } })
  const started = await turns.start({ sessionId: "s1", content: "Inspect", model: "local", execution: "local-codex" })
  if (!started.runId) throw new Error("Missing run")
  await finished(turns, started.runId)
  const stored = (await store.load())[0]
  expect(stored).toMatchObject({ version: 2, ownerKind: "account", status: "completed" })
  expect(stored?.owner).not.toBe(createHash("sha256").update("old-token").digest("hex"))
  const resumed = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "new-token" }) })
  expect((await resumed.latest("s1"))?.runId).toBe(started.runId)
  const recovered = (await resumed.read(started.runId, 0)).events
  expect(recovered[0]).toMatchObject({ phase: "tool-result", message: "Command: git status\ncompleted · exit 0" })
  expect(recovered[1]?.content).toBe("retained local result")
  const other = createDesktopTurns({ store, readIdentity: async () => ({ issuer: "https://auth.example", subject: "other-user" }), readToken: async () => ({ access_token: "other-token" }) })
  expect((await other.read(started.runId, 0)).state).toBe("unavailable")
  expect(await other.stop(started.runId)).toBe(false)
  const otherIssuer = createDesktopTurns({ store, readIdentity: async () => ({ issuer: "https://another-authority.example", subject: "account-a" }), readToken: async () => ({ access_token: "token" }) })
  expect(await otherIssuer.latest("s1")).toBeNull()
})

test("a local protocol finish cannot complete the run before process shutdown is confirmed", async () => {
  const store = createDesktopRunStore(await directory())
  let release!: () => void
  const shutdown = new Promise<void>((resolve) => { release = resolve })
  let began!: () => void
  const ready = new Promise<void>((resolve) => { began = resolve })
  const turns = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "token-a" }), executeLocal: async (_input, emit) => {
    emit({ type: "finish", reason: "completed" })
    began()
    await shutdown
  } })
  const started = await turns.start({ sessionId: "s1", content: "Inspect", model: "local", execution: "local-codex" })
  if (!started.runId) throw new Error("Missing run")
  await ready
  expect((await turns.read(started.runId, 0)).done).toBe(false)
  expect((await turns.read(started.runId, 0)).events).toEqual([])
  await turns.stop(started.runId)
  expect((await turns.read(started.runId, 0)).status).toBe("stopping")
  expect((await store.load())[0]?.status).toBe("stopping")
  expect((await turns.read(started.runId, 0)).done).toBe(false)
  release()
  expect(await finished(turns, started.runId)).toMatchObject({ status: "cancelled", done: true })
  expect((await store.load())[0]?.status).toBe("cancelled")
})

test("an unconfirmed local shutdown remains unconfirmed after restart", async () => {
  const store = createDesktopRunStore(await directory())
  const turns = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "token-a" }), executeLocal: async (input) => {
    await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => resolve(), { once: true }))
    throw new CodexShutdownError()
  } })
  const started = await turns.start({ sessionId: "s1", content: "Inspect", model: "local", execution: "local-codex" })
  if (!started.runId) throw new Error("Missing run")
  await turns.stop(started.runId)
  expect(await finished(turns, started.runId)).toMatchObject({ status: "shutdown-unconfirmed", done: true })
  const resumed = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "new-token" }) })
  expect((await resumed.latest("s1"))?.status).toBe("shutdown-unconfirmed")
})

test("restart during local shutdown preserves uncertainty instead of claiming cancellation", async () => {
  const store = createDesktopRunStore(await directory())
  const id = randomUUID()
  const accountOwner = createHash("sha256").update(JSON.stringify(["nova-desktop-account-v1", "https://auth.example", "account-a"])).digest("hex")
  await store.save({ version: 2, ownerKind: "account", id, owner: accountOwner, sessionId: "s1", prompt: "Inspect", model: "local", execution: "local-codex", status: "stopping", events: [], created: Date.now() })
  const turns = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "new-token" }) })
  expect((await turns.latest("s1"))?.status).toBe("shutdown-unconfirmed")
  const page = await turns.read(id, 0)
  expect(page.status).toBe("shutdown-unconfirmed")
  expect(page.events[0]?.message).toContain("shutdown could not be confirmed")
  expect(page.events.at(-1)?.reason).toBe("shutdown-unconfirmed")
})

test("legacy journals migrate only with their exact original token and a verified identity", async () => {
  const store = createDesktopRunStore(await directory())
  const id = randomUUID()
  await store.save({ version: 1, id, owner, sessionId: "s1", prompt: "old", model: "model", execution: "cloud", status: "completed", created: Date.now(), events: [] })
  const rotated = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "new-token" }) })
  expect(await rotated.latest("s1")).toBeNull()
  const unverified = createDesktopTurns({ store, readIdentity: async () => null, readToken: async () => ({ access_token: "token-a" }) })
  expect((await unverified.read(id, 0)).state).toBe("unavailable")
  expect((await unverified.start({ sessionId: "s2", content: "Hi", model: "deepseek-v4-flash" })).state).toBe("identity-unavailable")
  expect((await store.load())[0]?.version).toBe(1)
  const original = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "token-a" }) })
  expect((await original.latest("s1"))?.runId).toBe(id)
  expect((await store.load())[0]).toMatchObject({ version: 2, ownerKind: "account" })
  const restarted = createDesktopTurns({ store, readIdentity: identity, readToken: async () => ({ access_token: "new-token" }) })
  expect((await restarted.latest("s1"))?.runId).toBe(id)
})

test("restart recovers stable observed cursors without replaying an interrupted mutation", async () => {
  const path = await directory()
  const store = createDesktopRunStore(path)
  const id = randomUUID()
  await store.save({ version: 1, id, owner, sessionId: "s1", prompt: "Explain", model: "deepseek-v4-flash", execution: "cloud", status: "running", created: Date.now(), events: [{ type: "text", content: "saved" }] })
  let token = "token-a"
  let subject = "account-a"
  let executions = 0
  const turns = createDesktopTurns({ store, readIdentity: async () => ({ issuer: "https://auth.example", subject }), readToken: async () => ({ access_token: token }), fetcher: async () => { executions++; throw new Error("must not replay") } })
  expect((await turns.latest("s1"))?.status).toBe("interrupted")
  const page = await turns.read(id, 0)
  expect(page.done).toBe(true)
  expect(page.events[0]).toMatchObject({ id: `${id}:0`, cursor: 1, content: "saved" })
  expect(page.events[1]?.message).toContain("may still be active")
  expect((await turns.read(id, 1)).events[0]?.id).toBe(`${id}:1`)
  expect((await turns.read(id, page.next)).events).toEqual([])
  expect(executions).toBe(0)
  token = "token-b"
  expect((await turns.read(id, 0)).events[0]?.content).toBe("saved")
  subject = "account-b"
  expect(await turns.latest("s1")).toBeNull()
  expect((await turns.read(id, 0)).state).toBe("unavailable")
  expect(await turns.stop(id)).toBe(false)
  expect((await readFile(join(path, `${id}.json`), "utf8"))).not.toContain("token-a")
})

test("local task events persist and cancellation reaches the dedicated executor", async () => {
  const store = createDesktopRunStore(await directory())
  let began!: () => void
  let stopped = false
  const ready = new Promise<void>((resolve) => { began = resolve })
  const turns = createDesktopTurns({ store, readIdentity: async () => ({ issuer: "https://auth.example", subject: "account-a" }), readToken: async () => ({ access_token: "token-a" }), executeLocal: async (input, emit) => {
    emit({ type: "text", content: "local reply" })
    began()
    await new Promise<void>((resolve) => input.signal.addEventListener("abort", () => { stopped = true; resolve() }, { once: true }))
    emit({ type: "finish", reason: "interrupted" })
  } })
  const started = await turns.start({ sessionId: "s1", content: "Inspect", model: "local-model", execution: "local-codex" })
  if (!started.runId) throw new Error("Missing run")
  await ready
  expect((await turns.read(started.runId, 0)).events[0]?.content).toBe("local reply")
  expect((await store.load())[0]?.events[0]?.content).toBe("local reply")
  expect((await turns.start({ sessionId: "s1", content: "Duplicate", model: "local-model", execution: "local-codex" })).state).toBe("busy")
  expect(await turns.stop(started.runId)).toBe(true)
  for (let attempt = 0; attempt < 100 && !(await turns.read(started.runId, 0)).done; attempt++) await Bun.sleep(5)
  expect(stopped).toBe(true)
  expect((await turns.read(started.runId, 0)).done).toBe(true)
})

test("run retention deletes expired records and refuses incompatible storage", async () => {
  const path = await directory()
  const store = createDesktopRunStore(path)
  const id = randomUUID()
  await store.save({ version: 1, id, owner, sessionId: "s1", prompt: "old", model: "model", execution: "cloud", status: "completed", created: Date.now() - DESKTOP_RUN_RETENTION_MS - 1, events: [] })
  expect(await store.load()).toEqual([])
  expect(await readdir(path)).toEqual([])
  await writeFile(join(path, `${id}.json`), JSON.stringify({ version: 2, id }))
  await expect(store.load()).rejects.toThrow()
})

test("preferences persist independently, validate updates and preserve corrupt files", async () => {
  const path = join(await directory(), "preferences.json")
  const preferences = createDesktopPreferences(path)
  expect(await preferences.read()).toEqual(DEFAULT_DESKTOP_PREFERENCES)
  await preferences.save({ ...DEFAULT_DESKTOP_PREFERENCES, chatFontSize: 16, sendOnEnter: true })
  expect((await createDesktopPreferences(path).read()).chatFontSize).toBe(16)
  await expect(preferences.save({ ...DEFAULT_DESKTOP_PREFERENCES, access_token: "secret" })).rejects.toThrow()
  await writeFile(path, "broken")
  await expect(preferences.read()).rejects.toThrow("invalid")
  expect(await readFile(path, "utf8")).toBe("broken")
})

test("legacy preference import previews exact changes and supports guarded durable rollback", async () => {
  const path = join(await directory(), "preferences.json")
  const preferences = createDesktopPreferences(path)
  const preview = await preferences.previewImport({ defaultModel: "kimi-k2-6" })
  expect((await preferences.read()).defaultModel).toBe("deepseek-v4-flash")
  expect(preview.after.defaultModel).toBe("kimi-k2-6")
  expect((await preferences.applyImport(preview.id)).defaultModel).toBe("kimi-k2-6")
  expect((await createDesktopPreferences(path).rollbackImport()).defaultModel).toBe("deepseek-v4-flash")
  const stale = await preferences.previewImport({ defaultModel: "minimax-m3" })
  await preferences.save({ ...DEFAULT_DESKTOP_PREFERENCES, chatFontSize: 16 })
  await expect(preferences.applyImport(stale.id)).rejects.toThrow("changed")
  await expect(preferences.previewImport({ defaultModel: "unsupported" })).rejects.toThrow()
  await expect(preferences.previewImport({ defaultModel: "kimi-k2-6", access_token: "secret" })).rejects.toThrow()
  const fresh = await preferences.previewImport({ defaultModel: "kimi-k2-6" })
  await preferences.applyImport(fresh.id)
  await preferences.save({ ...DEFAULT_DESKTOP_PREFERENCES, chatFontSize: 18 })
  await expect(preferences.rollbackImport()).rejects.toThrow("overwrite")
})
