import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { createDesktopProvidersHandler } from "@/modules/nova/desktop-providers"
import { desktopProviderService } from "@/modules/nova/desktop-provider-runtime"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = createDesktopProvidersHandler({ getUser: getDesktopReviewUser, catalog: desktopProviderService.catalog })
