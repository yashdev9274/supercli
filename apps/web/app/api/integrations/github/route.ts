import { NextRequest, NextResponse } from "next/server"
import { auth } from "@super/auth/server"
import { headers } from "next/headers"

import { beginProviderConnect } from "@/modules/integrations/lib/connect-flow"
import type { OAuthReturnTo } from "@/modules/integrations/lib/oauth-state"

/**
 * GET /api/integrations/github
 * Start Composio-hosted GitHub OAuth for the user's organization.
 * Pass ?return_to=nova to land back on the Nova /connections page.
 */
export async function GET(request: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const returnTo: OAuthReturnTo = request.nextUrl.searchParams.get("return_to") === "nova" ? "nova" : "web"
  const result = await beginProviderConnect({ userId: session.user.id, provider: "github", returnTo })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 })
  return NextResponse.redirect(result.redirectUrl)
}
