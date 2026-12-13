import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { listMemorySuggestions, reviewMemorySuggestion } from "@/modules/nova/agent-memory/suggestions"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try { const { id } = await context.params; return Response.json({ suggestions: await listMemorySuggestions(await agentUser(), id) }, { headers: { "Cache-Control": "no-store" } }) }
  catch (error) { return agentFailure(error) }
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Invalid origin" }, { status: 403 })
  try { const { id } = await context.params; return Response.json(await reviewMemorySuggestion(await agentUser(), id, await agentBody(request))) }
  catch (error) { return agentFailure(error) }
}
