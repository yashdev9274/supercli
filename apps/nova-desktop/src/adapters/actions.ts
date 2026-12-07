import type * as Dashboard from "../../../web/modules/dashboard/actions"
import type * as Analytics from "../../../web/modules/dashboard/actions/analytics"
export type { ReviewItem, ReviewDetail, PrDiffFile, PrGithubDetails } from "../../../web/modules/dashboard/actions"
export type { RepoOption } from "../../../web/modules/dashboard/actions/analytics"

async function action<T>(name: string, args: unknown[]): Promise<T> {
  const response = await fetch("/api/nova/client-actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, args }) })
  if (response.status === 404 || response.status === 405) {
    throw new Error("Pull requests are unavailable because the Nova server needs an update. Deploy the desktop client-actions API, then retry.")
  }
  if (response.status === 401) throw new Error("Your Nova session expired. Sign in again to load pull requests.")
  if (response.status === 400 && (name === "getPrGithubDetails" || name === "commentOnPullRequest")) {
    throw new Error("The Nova server does not support this PR action yet. Update the hosted Nova server and retry.")
  }
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("The Nova server returned an unexpected response. Retry loading pull requests.")
  }
  let body: { result?: T; error?: unknown }
  try { body = JSON.parse(await response.text()) }
  catch { throw new Error("The Nova server returned invalid review data. Retry loading pull requests.") }
  if (!body || typeof body !== "object") throw new Error("The Nova server returned invalid review data.")
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Nova request failed")
  if (!("result" in body)) throw new Error("The Nova server returned an incomplete review response.")
  return body.result as T
}
export const getConnectedRepos: typeof Analytics.getConnectedRepos = () => action("getConnectedRepos", [])
export const getReviews: typeof Dashboard.getReviews = (...args) => action("getReviews", args)
export const getReview: typeof Dashboard.getReview = (...args) => action("getReview", args)
export const getPrDiffFiles: typeof Dashboard.getPrDiffFiles = (...args) => action("getPrDiffFiles", args)
export const queueReview: typeof Dashboard.queueReview = (...args) => action("queueReview", args)

export const getPrGithubDetails: typeof Dashboard.getPrGithubDetails = (...args) => action("getPrGithubDetails", args)
export const commentOnPullRequest: typeof Dashboard.commentOnPullRequest = (...args) => action("commentOnPullRequest", args)
