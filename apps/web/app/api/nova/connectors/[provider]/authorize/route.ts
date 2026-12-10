import { auth } from "@super/auth/server"
import { NextResponse } from "next/server"

import { ensureUserOrganization } from "@/modules/integrations/lib/org"
import { connectorDefinition } from "@/modules/nova/connectors/config"
import { createConnectorState } from "@/modules/nova/connectors/state"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  try {
    const session = await auth.api.getSession({ headers: request.headers })
    if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const definition = connectorDefinition((await params).provider)
    if (!definition) return NextResponse.json({ error: "Unknown bot provider" }, { status: 404 })

    const organizationId = await ensureUserOrganization(session.user.id)
    const state = createConnectorState({
      userId: session.user.id,
      organizationId,
      provider: definition.provider,
      returnTo: "web",
    })
    const redirectUrl = definition.authorizeUrl(state)
    if (!redirectUrl) {
      return NextResponse.json({
        error: `${definition.displayName} bot installation is not configured on the Nova server. Ask your administrator to enable the Nova ${definition.displayName} app, then try again. You can still connect your account below.`,
      }, { status: 503 })
    }
    return NextResponse.json({ redirectUrl: redirectUrl.toString() }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[api/nova/connectors/authorize]", error)
    return NextResponse.json({ error: "Could not start bot installation. Try again." }, { status: 500 })
  }
}
