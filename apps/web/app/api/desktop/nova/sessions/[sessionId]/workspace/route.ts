import { getDesktopReviewUser } from "@/lib/desktop-auth"
import { createDesktopWorkspaceHandlers } from "@/modules/nova/local-projects/desktop-workspace-route"
import { bindLocalWorktree, getLocalWorktreeBinding, LocalWorktreeBindingError } from "@/modules/nova/local-projects/worktree-binding"

export const runtime = "nodejs"
const handlers = createDesktopWorkspaceHandlers({
  getUser: getDesktopReviewUser,
  getBinding: getLocalWorktreeBinding,
  bind: bindLocalWorktree,
  errorStatus: (error) => error instanceof LocalWorktreeBindingError ? error.status : null,
})
export const GET = handlers.GET
export const POST = handlers.POST
