import { createHash, randomBytes } from "node:crypto"
import prisma from "@super/db"
import { z } from "zod"
import { verifyComputerDeviceProof } from "@super/nova/computer-device"
import { computerOrganization } from "./connected-computers"

export const computerLinkCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const hashCode = (code: string) => `computer-link-v1:${createHash("sha256").update(code).digest("hex")}`
const enrollSchema = z.object({
  operation: z.literal("link"), publicId: z.string().uuid(), publicKey: z.string().min(32).max(256),
  timestamp: z.number().int().safe(), nonce: computerLinkCode, signature: z.string().max(128),
  payload: z.object({ code: computerLinkCode, displayName: z.string().min(1).max(100).refine(value => value.trim().length > 0) }).strict(),
}).strict()

export async function issueComputerLink(userId: string) {
  const organizationId = await computerOrganization(userId)
  const membership = await prisma.organizationMembership.findFirstOrThrow({ where: { userId, organizationId, status: "active" } })
  const code = randomBytes(32).toString("base64url")
  const expiresAt = new Date(Date.now() + 5 * 60_000)
  await prisma.desktopControlEnrollment.create({ data: { codeHash: hashCode(code), userId, organizationId, membershipId: membership.id, expiresAt } })
  return { url: `nova-computer://connect?code=${code}`, expiresAt: expiresAt.toISOString() }
}

export async function previewComputerLink(code: string) {
  const row = await prisma.desktopControlEnrollment.findUnique({ where: { codeHash: hashCode(computerLinkCode.parse(code)) } })
  if (!row || row.usedAt || row.expiresAt <= new Date()) throw new Error("Connection request expired")
  const membership = await prisma.organizationMembership.findFirst({ where: { id: row.membershipId, userId: row.userId, organizationId: row.organizationId, status: "active" } })
  if (!membership) throw new Error("Account unavailable")
  const user = await prisma.user.findUniqueOrThrow({ where: { id: row.userId }, select: { email: true } })
  return { account: user.email, expiresAt: row.expiresAt.toISOString() }
}

export async function enrollComputerLink(value: unknown) {
  const input = enrollSchema.parse(value)
  if (!verifyComputerDeviceProof(input)) throw new Error("Invalid computer proof")
  return prisma.$transaction(async tx => {
    const row = await tx.desktopControlEnrollment.findUnique({ where: { codeHash: hashCode(input.payload.code) } })
    if (!row || row.usedAt || row.expiresAt <= new Date()) throw new Error("Connection request expired")
    const member = await tx.organizationMembership.findFirst({ where: { id: row.membershipId, userId: row.userId, organizationId: row.organizationId, status: "active" } })
    if (!member) throw new Error("Account unavailable")
    const consumed = await tx.$executeRaw`UPDATE "desktop_control_enrollment" SET "usedAt" = clock_timestamp() WHERE "id" = ${row.id} AND "usedAt" IS NULL AND "expiresAt" > clock_timestamp()`
    if (consumed !== 1) throw new Error("Connection request already used")
    const device = await tx.desktopDevice.create({ data: {
      devicePublicId: input.publicId, publicKey: input.publicKey, userId: row.userId, organizationId: row.organizationId,
      displayName: input.payload.displayName.trim(), status: "cua-enable-requested", lastSeenAt: new Date(),
    } })
    await tx.desktopControlDevice.create({ data: { deviceId: device.id, userId: row.userId, organizationId: row.organizationId, membershipId: member.id } })
    return { deviceId: device.id }
  }, { isolationLevel: "Serializable" })
}
