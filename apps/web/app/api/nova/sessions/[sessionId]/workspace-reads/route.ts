import { auth } from "@super/auth/server"
import { workspaceReadRoute } from "@/modules/nova/local-projects/workspace-read-route"

export const runtime = "nodejs"
export async function GET(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user.id) return Response.json({ error: "Unauthorized" }, { status: 401 })
  if (request.method === "POST" && request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Invalid origin" }, { status: 403 })
  return workspaceReadRoute(request, (await context.params).sessionId, session.user.id)
}
export const POST = GET
