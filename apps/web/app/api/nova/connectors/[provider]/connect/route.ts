import { auth } from "@super/auth/server"
import { NextResponse } from "next/server"

import { beginProviderConnect } from "@/modules/integrations/lib/connect-flow"
import { connectorDefinition } from "@/modules/nova/connectors/config"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  try {
    const session = await auth.api.getSession({ headers: request.headers })
    if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    const definition = connectorDefinition((await params).provider)
    if (!definition) return NextResponse.json({ error: "Unknown bot provider" }, { status: 404 })
    const result = await beginProviderConnect({
      userId: session.user.id,
      provider: definition.provider,
      returnTo: "nova",
    })
    if (!result.ok) {
      const error = result.error === "composio_not_configured"
        ? "Bot account connections are not configured on the Nova server. Ask your administrator to enable Composio, then try again."
        : `Could not start the ${definition.displayName} account connection. Try again.`
      return NextResponse.json({ error }, { status: 503 })
    }
    return NextResponse.json({ redirectUrl: result.redirectUrl }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[api/nova/connectors/connect]", error)
    return NextResponse.json({ error: "Could not start account connection. Try again." }, { status: 500 })
  }
}
