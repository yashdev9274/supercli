import prisma from "@super/db"
import { verifyComputerDeviceProof } from "@super/nova/computer-device"
import { computerDeviceProofSchema, handleComputerDevice } from "@/modules/nova/desktop-control/computer-device-route"

export const runtime = "nodejs"
export async function POST(request: Request) {
  try {
    const text = await request.clone().text()
    if (text.length > 70_000) throw new Error("Request too large")
    const proof = computerDeviceProofSchema.parse(JSON.parse(text))
    if (!verifyComputerDeviceProof(proof)) throw new Error("Invalid proof")
    const device = await prisma.desktopDevice.findUnique({ where: { devicePublicId: proof.publicId } })
    if (!device || device.publicKey !== proof.publicKey || device.revokedAt) throw new Error("Device unavailable")
    return handleComputerDevice(request, device.userId, true)
  } catch { return Response.json({ error: "Computer connection denied" }, { status: 409 }) }
}
