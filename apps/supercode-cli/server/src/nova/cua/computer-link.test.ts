import { expect, test } from "bun:test"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { verifyComputerDeviceProof } from "@super/nova/computer-device"
import { createComputerLink } from "./computer-link"
import { computerLinkStore, type LinkedComputerIdentity } from "./computer-link-store"

test("only a current native approval enrolls a new key, without a desktop login", async () => {
  let enrollments = 0
  let saved: LinkedComputerIdentity | null = null
  let stopped = false
  const link = createComputerLink({
    disconnect: async () => { stopped = true }, save: async identity => { saved = identity },
    fetcher: async (_url, init) => {
      expect(new Headers(init?.headers).has("authorization")).toBe(false)
      const body = JSON.parse(String(init?.body))
      if (!body.operation) return Response.json({ account: "web@example.com", expiresAt: new Date(Date.now() + 60_000).toISOString() })
      expect(verifyComputerDeviceProof(body)).toBe(true)
      expect(body.payload.code).toBe("a".repeat(43))
      enrollments++
      return Response.json({ deviceId: "linked-device" })
    },
  })
  const preview = await link.preview({ code: "a".repeat(43) })
  expect(preview.account).toBe("web@example.com")
  expect(enrollments).toBe(0)
  expect(saved).toBeNull()
  expect(await link.approve({ approvalId: preview.approvalId })).toEqual({ deviceId: "linked-device" })
  expect(saved).not.toBeNull()
  expect(stopped).toBe(true)
  await expect(link.approve({ approvalId: preview.approvalId })).rejects.toThrow("expired")
  expect(enrollments).toBe(1)
})

test("expired local approval never enrolls or saves an identity", async () => {
  let now = Date.now()
  let posts = 0
  const link = createComputerLink({ now: () => now, fetcher: async () => {
    posts++
    return Response.json({ account: "web@example.com", expiresAt: new Date(now + 1000).toISOString() })
  }, save: async () => { throw new Error("Must not save") } })
  const preview = await link.preview({ code: "b".repeat(43) })
  now += 1001
  await expect(link.approve({ approvalId: preview.approvalId })).rejects.toThrow("expired")
  expect(posts).toBe(1)
})

test("linked key persists privately without modifying desktop credentials", async () => {
  const home = await mkdtemp(join(tmpdir(), "nova-linked-key-"))
  try {
    const store = computerLinkStore(home)
    expect(await store.read()).toBeNull()
    const value = { publicId: crypto.randomUUID(), privateKey: "test-private-key" }
    await store.save(value)
    expect(await computerLinkStore(home).read()).toEqual(value)
    if (process.platform !== "win32") expect((await stat(join(home, ".nova", "desktop", "linked-computer.json"))).mode & 0o777).toBe(0o600)
  } finally { await rm(home, { recursive: true, force: true }) }
})
