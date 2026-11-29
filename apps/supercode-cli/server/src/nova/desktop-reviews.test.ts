import { expect, test } from "bun:test"

import { createDesktopReviews } from "./desktop-reviews"

test("review detail uses the authenticated fixed endpoint and validates identity", async () => {
  const calls: string[] = []
  const detail = { id: "owner__repo__12", prNumber: 12, prTitle: "Fix", status: "completed", review: "Looks good", body: null, prState: "open", baseRef: "main", headRef: "fix", additions: 2, deletions: 1, changedFiles: 1 }
  const reviews = createDesktopReviews({ readToken: async () => ({ access_token: "token" }), fetcher: async (url, init) => {
    calls.push(url)
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer token")
    expect(init.redirect).toBe("error")
    return Response.json(detail)
  } })
  expect(await reviews.read(detail.id)).toMatchObject(detail)
  expect(calls).toEqual(["https://nova.supercodeai.tech/api/desktop/reviews/owner__repo__12"])
  await expect(reviews.read("../bad")).rejects.toThrow()
  await expect(reviews.read("different")).rejects.toThrow("identity mismatch")
})
