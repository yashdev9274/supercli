import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { handleComputerDevice } from "@/modules/nova/desktop-control/computer-device-route"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export async function POST(request: Request) {
  try {
    const user = await getDesktopReviewUser(request.headers.get("authorization"))
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
    return handleComputerDevice(request, user.id)
  } catch { return Response.json({ error: "Desktop authentication unavailable" }, { status: 503 }) }
}
