import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { startLocalTurn, finishLocalTurn, localTurnStatus } from "@/modules/nova/sessions/local-turn"

async function handle(request: Request, context: { params: Promise<{ sessionId: string }> }, finish: boolean) {
  try {
    const userId = await agentUser()
    const { sessionId } = await context.params
    const body = await agentBody(request)
    const result = finish ? await finishLocalTurn(userId, sessionId, body) : await startLocalTurn(userId, sessionId, body)
    return Response.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    if (error instanceof Error && !("statusCode" in error) && error.name !== "ZodError") return Response.json({ error: error.message }, { status: 409 })
    return agentFailure(error)
  }
}
export const POST = (request: Request, context: { params: Promise<{ sessionId: string }> }) => handle(request, context, false)
export const PATCH = (request: Request, context: { params: Promise<{ sessionId: string }> }) => handle(request, context, true)

export async function GET(request: Request, context: { params: Promise<{ sessionId: string }> }) {
  try {
    const userId = await agentUser()
    const { sessionId } = await context.params
    const runId = new URL(request.url).searchParams.get("runId") ?? ""
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(runId)) return Response.json({ error: "Invalid delivery" }, { status: 400 })
    return Response.json(await localTurnStatus(userId, sessionId, runId), { headers: { "Cache-Control": "no-store" } })
  } catch (error) { return agentFailure(error) }
}
