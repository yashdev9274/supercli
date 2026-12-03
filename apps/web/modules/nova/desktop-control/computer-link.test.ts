import { beforeEach, expect, mock, test } from "bun:test"
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto"
import { computerDeviceMessage } from "@super/nova/computer-device"

let enrollment: { id: string; codeHash: string; userId: string; organizationId: string; membershipId: string; expiresAt: Date; usedAt: Date | null } | null
let active = true
let created: Record<string, unknown>[] = []
const db = {
  organizationMembership: { findFirst: async () => active ? { id: "member" } : null, findFirstOrThrow: async () => { if (!active) throw new Error("Inactive"); return { id: "member" } } },
  user: { findUniqueOrThrow: async () => ({ email: "web@example.com" }) },
  desktopControlEnrollment: {
    create: async ({ data }: { data: NonNullable<typeof enrollment> }) => { enrollment = { ...data, id: "request", usedAt: null }; return enrollment },
    findUnique: async ({ where }: { where: { codeHash: string } }) => enrollment?.codeHash === where.codeHash ? enrollment : null,
  },
  desktopDevice: { create: async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return { id: "device", ...data } } },
  desktopControlDevice: { create: async ({ data }: { data: Record<string, unknown> }) => data },
  $executeRaw: async () => {
    if (!enrollment || enrollment.usedAt || enrollment.expiresAt <= new Date()) return 0
    enrollment.usedAt = new Date()
    return 1
  },
}
mock.module("@super/db", () => ({ default: { ...db, $transaction: async (fn: (tx: typeof db) => unknown) => fn(db) } }))
mock.module("./connected-computers", () => ({ computerOrganization: async () => "org" }))
const { issueComputerLink, previewComputerLink, enrollComputerLink } = await import("./computer-link")
const key = generateKeyPairSync("ed25519")
function proof(code: string) {
  const input = {
    operation: "link", publicId: randomUUID(), publicKey: key.publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
    timestamp: Date.now(), nonce: randomBytes(32).toString("base64url"), payload: { code, displayName: "Mac" },
  }
  return { ...input, signature: sign(null, computerDeviceMessage(input.operation, input.publicId, input.publicKey, input.timestamp, input.nonce, input.payload), key.privateKey).toString("base64url") }
}
beforeEach(() => { enrollment = null; active = true; created = [] })

test("one-time computer link binds the approved key to the requesting web account", async () => {
  const { url } = await issueComputerLink("web-user")
  const code = new URL(url).searchParams.get("code")!
  expect(enrollment?.codeHash).toStartWith("computer-link-v1:")
  expect(enrollment?.codeHash).not.toContain(code)
  expect((await previewComputerLink(code)).account).toBe("web@example.com")
  const signed = proof(code)
  expect(await enrollComputerLink(signed)).toEqual({ deviceId: "device" })
  expect(created[0]).toMatchObject({ userId: "web-user", organizationId: "org", publicKey: signed.publicKey, devicePublicId: signed.publicId, status: "cua-enable-requested" })
  await expect(enrollComputerLink(signed)).rejects.toThrow("expired")
  expect(created).toHaveLength(1)
})

test("expired requests and removed membership cannot grant Mac access", async () => {
  const { url } = await issueComputerLink("web-user")
  const code = new URL(url).searchParams.get("code")!
  enrollment!.expiresAt = new Date(0)
  await expect(previewComputerLink(code)).rejects.toThrow("expired")
  await expect(enrollComputerLink(proof(code))).rejects.toThrow("expired")
  enrollment!.expiresAt = new Date(Date.now() + 60_000)
  active = false
  await expect(enrollComputerLink(proof(code))).rejects.toThrow("unavailable")
  expect(created).toHaveLength(0)
})

test("tampering with the identity or injecting a different user is rejected", async () => {
  const { url } = await issueComputerLink("web-user")
  const code = new URL(url).searchParams.get("code")!
  const tampered = proof(code)
  tampered.publicId = randomUUID()
  await expect(enrollComputerLink(tampered)).rejects.toThrow("proof")
  await expect(enrollComputerLink({ ...proof(code), userId: "attacker" })).rejects.toThrow()
  expect(created).toHaveLength(0)
})
