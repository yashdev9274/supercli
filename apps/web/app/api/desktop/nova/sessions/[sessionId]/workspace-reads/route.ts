import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { workspaceReadRoute } from "@/modules/nova/local-projects/workspace-read-route"

export const runtime = "nodejs"
export async function GET(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  const user = await getDesktopReviewUser(request.headers.get("authorization"))
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
  return workspaceReadRoute(request, (await context.params).sessionId, user.id)
}
export const POST = GET
