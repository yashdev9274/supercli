import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { getLocalWorktreeBinding } from "@/modules/nova/local-projects/worktree-binding"
import { createDesktopTurnHandler } from "@/modules/nova/sessions/desktop-turn-route"
import { runWebTurn } from "@/modules/nova/sessions/turn"
import { prepareDesktopProvider } from "@/modules/nova/desktop-provider-runtime"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 600
export const POST = createDesktopTurnHandler({
  getUser: getDesktopReviewUser,
  getBinding: getLocalWorktreeBinding,
  prepareProvider: prepareDesktopProvider,
  runTurn: runWebTurn,
})
