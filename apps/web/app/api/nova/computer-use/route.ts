import { auth } from "@super/auth/server"
import prisma from "@super/db"
import { z } from "zod"
import { computerOrganization, listConnectedComputers } from "@/modules/nova/desktop-control/connected-computers"
import { COMPUTER_CAPABILITY } from "@/modules/nova/desktop-control/live"
import { isComputerRequestOrigin } from "@/modules/nova/desktop-control/request-origin"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user.id) return Response.json({ error: "Unauthorized" }, { status: 401 })
  try { return Response.json({ devices: await listConnectedComputers(session.user.id) }, { headers: { "Cache-Control": "no-store" } }) }
  catch { return Response.json({ error: "Could not load connected computers" }, { status: 503 }) }
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user.id) return Response.json({ error: "Unauthorized" }, { status: 401 })
  if (!isComputerRequestOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 })
  try {
    const input = z.union([
      z.object({ deviceId: z.string().min(1).max(128), enabled: z.boolean() }).strict(),
      z.object({ deviceId: z.string().min(1).max(128), disconnect: z.literal(true) }).strict(),
    ]).parse(await request.json())
    const disconnect = "disconnect" in input
    const enabled = "enabled" in input && input.enabled
    const organizationId = await computerOrganization(session.user.id)
    const update = await prisma.desktopDevice.updateMany({ where: { id: input.deviceId, userId: session.user.id, organizationId, revokedAt: null, status: { startsWith: "cua-" } }, data: { status: enabled ? "cua-enable-requested" : "cua-disable-requested", ...(disconnect ? { revokedAt: new Date() } : {}) } })
    if (update.count !== 1) throw new Error("Device unavailable")
    if (!enabled) await prisma.toolInvocation.updateMany({ where: { capability: COMPUTER_CAPABILITY, status: { in: ["pending", "executing"] }, arguments: { path: ["deviceId"], equals: input.deviceId } }, data: { status: "completed", completedAt: new Date(), result: { successful: false, error: "Computer use was stopped. An in-flight action may be partial; inspect the computer before retrying." } } })
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
  } catch { return Response.json({ error: "Could not update this computer" }, { status: 409 }) }
}
