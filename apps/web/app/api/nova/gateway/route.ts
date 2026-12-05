import { handleNovaGatewayMcp } from "@/modules/nova/gateway/mcp"
import { verifyGatewayGrant } from "@/modules/nova/gateway/token"

/**
 * Nova Agent Gateway endpoint (web lane). External coding agents (Codex
 * app-server, Claude, …) POST MCP JSON-RPC here with
 * `Authorization: Bearer <grant>` issued per session via issueGatewayGrant.
 */
export async function POST(request: Request) {
  const header = request.headers.get("authorization") ?? ""
  // Agents that cannot set headers (codex mcp url config) pass ?grant= instead.
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : new URL(request.url).searchParams.get("grant") ?? ""
  const grant = token ? verifyGatewayGrant(token) : null
  if (!grant) return Response.json({ error: "Invalid or expired gateway grant" }, { status: 401 })
  return handleNovaGatewayMcp(request, { sessionId: grant.sessionId, userId: grant.userId })
}
