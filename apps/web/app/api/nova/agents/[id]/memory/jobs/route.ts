import { z } from "zod"
import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { listMemoryJobs, retryMemoryJob } from "@/modules/nova/agent-memory/jobs"

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    const jobs = await listMemoryJobs(await agentUser(), id)
    return Response.json({ storage: "Nova database indexing jobs", scope: "most_recent_50", jobs }, { headers: { "Cache-Control": "no-store", ...(new URL(request.url).searchParams.has("export") ? { "Content-Disposition": 'attachment; filename="agent-history-jobs.json"' } : {}) } })
  } catch (error) { return agentFailure(error) }
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Invalid origin" }, { status: 403 })
  try {
    const input = z.object({ jobId: z.string().min(1).max(128) }).strict().parse(await agentBody(request))
    const { id } = await context.params
    return Response.json(await retryMemoryJob(await agentUser(), id, input.jobId))
  } catch (error) { return agentFailure(error) }
}
