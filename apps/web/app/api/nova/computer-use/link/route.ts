import { auth } from "@super/auth/server"
import { issueComputerLink } from "@/modules/nova/desktop-control/computer-link"
import { isComputerRequestOrigin } from "@/modules/nova/desktop-control/request-origin"

export const runtime = "nodejs"
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user.id) return Response.json({ error: "Unauthorized" }, { status: 401 })
  if (!isComputerRequestOrigin(request)) return Response.json({ error: "Invalid origin" }, { status: 403 })
  try { return Response.json(await issueComputerLink(session.user.id), { headers: { "Cache-Control": "no-store" } }) }
  catch { return Response.json({ error: "Could not request Mac access" }, { status: 409 }) }
}
