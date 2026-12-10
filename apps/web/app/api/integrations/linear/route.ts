import { NextRequest, NextResponse } from "next/server"
import { auth } from "@super/auth/server"
import { headers } from "next/headers"
import { getIntegrationsSettingsUrl, getNovaConnectionsUrl } from "@/modules/integrations/lib/app-url"
import { beginProviderConnect } from "@/modules/integrations/lib/connect-flow"
import type { OAuthReturnTo } from "@/modules/integrations/lib/oauth-state"

export const runtime = "nodejs"

function requestedReturnTo(request: NextRequest): OAuthReturnTo {
  return request.nextUrl.searchParams.get("return_to") === "nova" ? "nova" : "web"
}

/**
 * GET /api/integrations/linear
 * Start Composio-hosted Linear OAuth for the user's organization.
 * Pass ?return_to=nova to land back on the Nova /connections page.
 */
export async function GET(request: NextRequest) {
  const returnTo = requestedReturnTo(request)
  const failureUrl = (error: string) => returnTo === "nova"
    ? getNovaConnectionsUrl({ error }, request.nextUrl.origin)
    : getIntegrationsSettingsUrl({ error })
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    })
    if (!session?.user?.id) {
      return NextResponse.redirect(new URL("/login", request.nextUrl.origin))
    }

    const result = await beginProviderConnect({
      userId: session.user.id,
      provider: "linear",
      returnTo,
    })

    if (!result.ok) {
      return NextResponse.redirect(failureUrl(result.error))
    }

    return NextResponse.redirect(result.redirectUrl)
  } catch (error) {
    console.error("Linear Composio connect start error:", error)
    return NextResponse.redirect(failureUrl("linear_start_failed"))
  }
}
