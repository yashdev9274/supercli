import type * as Dashboard from "../../../web/modules/dashboard/actions"
import type * as Analytics from "../../../web/modules/dashboard/actions/analytics"
export type { ReviewItem, ReviewDetail, PrDiffFile } from "../../../web/modules/dashboard/actions"
export type { RepoOption } from "../../../web/modules/dashboard/actions/analytics"

async function action<T>(name: string, args: unknown[]): Promise<T> {
  const response = await fetch("/api/nova/client-actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, args }) })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? "Nova request failed")
  return body.result as T
}
export const getConnectedRepos: typeof Analytics.getConnectedRepos = () => action("getConnectedRepos", [])
export const getReviews: typeof Dashboard.getReviews = (...args) => action("getReviews", args)
export const getReview: typeof Dashboard.getReview = (...args) => action("getReview", args)
export const getPrDiffFiles: typeof Dashboard.getPrDiffFiles = (...args) => action("getPrDiffFiles", args)
export const queueReview: typeof Dashboard.queueReview = (...args) => action("queueReview", args)
