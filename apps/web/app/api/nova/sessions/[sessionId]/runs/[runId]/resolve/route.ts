import { auth } from "@super/auth/server"
import { headers } from "next/headers"
import { resolveTurnClaim } from "@/modules/nova/sessions/recovery"

export async function POST(_request: Request, context: { params: Promise<{ sessionId: string; runId: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 })
  const { sessionId, runId } = await context.params
  try { return Response.json(await resolveTurnClaim(session.user.id, sessionId, runId)) }
  catch (error) {
    const status = error instanceof Error && "statusCode" in error ? Number(error.statusCode) : 503
    return Response.json({ error: status === 409 ? "Uncertain run not found or already reviewed" : "Run review unavailable" }, { status })
  }
}
