import prisma from "@super/db"
import { ensureUserOrganization } from "@/modules/integrations/lib/org"

export const COMPUTER_ONLINE_MS = 30_000
export async function computerOrganization(userId: string) {
  const organizationId = await ensureUserOrganization(userId)
  const member = await prisma.organizationMembership.findFirst({ where: { userId, organizationId, status: "active" } })
  if (!member) throw new Error("Active membership required")
  return organizationId
}

export async function listConnectedComputers(userId: string) {
  const organizationId = await computerOrganization(userId)
  const devices = await prisma.desktopDevice.findMany({ where: { userId, organizationId, revokedAt: null, status: { startsWith: "cua-" } }, select: { id: true, displayName: true, status: true, lastSeenAt: true }, orderBy: { lastSeenAt: "desc" }, take: 50 })
  return devices.map((device) => ({
    id: device.id, displayName: device.displayName, state: device.status.replace("cua-", ""),
    online: Boolean(device.lastSeenAt && Date.now() - device.lastSeenAt.getTime() < COMPUTER_ONLINE_MS),
    enabled: device.status === "cua-enabled", lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
  }))
}

export async function requireConnectedComputer(userId: string, deviceId: string) {
  const organizationId = await computerOrganization(userId)
  const device = await prisma.desktopDevice.findFirst({ where: { id: deviceId, userId, organizationId, status: "cua-enabled", revokedAt: null, lastSeenAt: { gt: new Date(Date.now() - COMPUTER_ONLINE_MS) } } })
  if (!device) throw new Error("Selected computer is offline or computer use is disabled. Open Nova on that computer and enable computer use in settings.")
  return device
}
