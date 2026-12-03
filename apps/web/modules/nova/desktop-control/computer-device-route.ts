import prisma from "@super/db"
import { createHash } from "node:crypto"
import { z } from "zod"
import { verifyComputerDeviceProof } from "@super/nova/computer-device"
import { authorizeHarnessRun } from "../harness/durable-store"
import { computerOrganization } from "./connected-computers"
import { COMPUTER_CAPABILITY } from "./live"

const result = z.union([
  z.object({ successful: z.boolean(), text: z.string().max(16_000), truncated: z.boolean() }).strict(),
  z.object({ successful: z.literal(false), error: z.string().max(1000) }).strict(),
])
const command = { id: z.string().min(1).max(128), runId: z.string().min(1).max(128) }
const proof = { publicId: z.string().uuid(), publicKey: z.string().min(32).max(256), timestamp: z.number().int().safe(), nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/), signature: z.string().max(128) }
export const computerDeviceProofSchema = z.discriminatedUnion("operation", [
  z.object({ ...proof, operation: z.literal("heartbeat"), payload: z.object({ displayName: z.string().min(1).max(100), state: z.enum(["enabled", "disabled", "error", "permission-required"]) }).strict() }).strict(),
  z.object({ ...proof, operation: z.literal("claim"), payload: z.object(command).strict() }).strict(),
  z.object({ ...proof, operation: z.literal("complete"), payload: z.object({ ...command, result }).strict() }).strict(),
])

export async function handleComputerDevice(request: Request, userId: string, linkedOnly = false) {
  try {
    const text = await request.text()
    if (text.length > 70_000) throw new Error("Request too large")
    const input = computerDeviceProofSchema.parse(JSON.parse(text))
    if (!verifyComputerDeviceProof(input)) throw new Error("Invalid proof")
    const organizationId = await computerOrganization(userId)
    let device = await prisma.desktopDevice.findUnique({ where: { devicePublicId: input.publicId } })
    if (!linkedOnly && !device && input.operation === "heartbeat") device = await prisma.desktopDevice.create({ data: { devicePublicId: input.publicId, userId, organizationId, publicKey: input.publicKey, displayName: input.payload.displayName, status: "cua-disabled", lastSeenAt: new Date() } })
    if (!device || device.userId !== userId || device.organizationId !== organizationId || device.revokedAt || device.publicKey !== input.publicKey || !device.status.startsWith("cua-")) throw new Error("Device unavailable")
    if (linkedOnly) {
      const link = await prisma.desktopControlDevice.findFirst({ where: { deviceId: device.id, userId, organizationId, revokedAt: null } })
      const member = link && await prisma.organizationMembership.findFirst({ where: { id: link.membershipId, userId, organizationId, status: "active" } })
      if (!member) throw new Error("Computer link unavailable")
    }
    // Shared with the signed broker, so a signed message is accepted at most once.
    await prisma.desktopControlNonce.create({ data: { deviceId: device.id, nonceHash: `computer-v1:${createHash("sha256").update(input.nonce).digest("base64url")}` } })
    // Proofs expire after at most two minutes of permitted clock skew. Retain
    // three minutes of this protocol's nonces without changing broker receipts.
    await prisma.desktopControlNonce.deleteMany({ where: { deviceId: device.id, nonceHash: { startsWith: "computer-v1:" }, createdAt: { lt: new Date(Date.now() - 180_000) } } })
    if (input.operation === "heartbeat") {
      let status = device.status
      if (["cua-enable-requested", "cua-enabled"].includes(status)) {
        status = input.payload.state === "enabled" ? "cua-enabled" : input.payload.state === "error" ? "cua-error" : input.payload.state === "permission-required" ? "cua-permission-required" : "cua-enable-requested"
      } else if (status === "cua-disable-requested" && input.payload.state === "disabled") status = "cua-disabled"
      await prisma.desktopDevice.updateMany({ where: { id: device.id, status: device.status, revokedAt: null }, data: { lastSeenAt: new Date(), displayName: input.payload.displayName, status } })
      const current = await prisma.desktopDevice.findUniqueOrThrow({ where: { id: device.id } })
      const enabled = !current.revokedAt && ["cua-enabled", "cua-enable-requested"].includes(current.status)
      const rows = current.status === "cua-enabled" ? await prisma.toolInvocation.findMany({
        where: { capability: COMPUTER_CAPABILITY, status: "pending", arguments: { path: ["deviceId"], equals: device.id }, startedAt: { gt: new Date(Date.now() - 90_000) }, run: { desktopDeviceId: device.id, status: "executing", cancellationAt: null } },
        select: { id: true, runId: true, arguments: true, startedAt: true, run: { select: { agentSessionId: true } } }, take: 8, orderBy: { createdAt: "asc" },
      }) : []
      const requests = []
      for (const row of rows) {
        try {
          await authorizeHarnessRun(userId, row.run.agentSessionId, row.runId)
          requests.push({ id: row.id, runId: row.runId, call: (row.arguments as { call: unknown }).call, expiresAt: new Date(row.startedAt!.getTime() + 90_000).toISOString() })
        } catch { /* Cancelled and superseded runs cannot dispatch work. */ }
      }
      return Response.json({ deviceId: device.id, enabled, requests }, { headers: { "Cache-Control": "no-store" } })
    }
    if (device.status !== "cua-enabled") throw new Error("Computer use disabled")
    const row = await prisma.toolInvocation.findFirst({ where: { id: input.payload.id, runId: input.payload.runId, capability: COMPUTER_CAPABILITY, arguments: { path: ["deviceId"], equals: device.id }, run: { desktopDeviceId: device.id }, startedAt: { gt: new Date(Date.now() - 90_000) } }, include: { run: { select: { agentSessionId: true } } } })
    if (!row) throw new Error("Command unavailable")
    await authorizeHarnessRun(userId, row.run.agentSessionId, row.runId)
    const updated = await prisma.toolInvocation.updateMany({ where: { id: row.id, status: input.operation === "claim" ? "pending" : "executing", run: { status: "executing", cancellationAt: null, desktopDeviceId: device.id, desktopDevice: { status: "cua-enabled", revokedAt: null }, agentSession: { activeRunId: row.runId, initiatorMembership: { userId, status: "active" } } } }, data: input.operation === "claim" ? { status: "executing" } : { status: "completed", result: input.payload.result, completedAt: new Date() } })
    if (updated.count !== 1) throw new Error("Command already consumed")
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
  } catch { return Response.json({ error: "Computer request denied" }, { status: 409 }) }
}
