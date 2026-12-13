import { agentBody, agentFailure, agentUser } from "@/modules/nova/agents/http"
import { agentSkillsEnabled } from "@/modules/nova/agent-skills/contracts"
import { listAgentSkills, mutateAgentSkill } from "@/modules/nova/agent-skills/service"

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try { const { id } = await context.params; return Response.json({ enabled: agentSkillsEnabled(), skills: await listAgentSkills(await agentUser(), id) }, { headers: { "Cache-Control": "no-store" } }) }
  catch (error) { return agentFailure(error) }
}
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Invalid origin" }, { status: 403 })
  try { const { id } = await context.params; return Response.json({ skill: await mutateAgentSkill(await agentUser(), id, await agentBody(request)) }) }
  catch (error) { return agentFailure(error) }
}
