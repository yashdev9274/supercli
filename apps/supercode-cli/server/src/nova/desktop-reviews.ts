import { z } from "zod"

import { desktopAuth } from "./desktop-auth"
import type { DesktopApiOptions } from "./desktop-api"

const reviewId = z.string().regex(/^[A-Za-z0-9_.-]{1,256}$/)
const reviewSchema = z.object({
  id: reviewId,
  prNumber: z.number().int().positive(),
  prTitle: z.string().max(500),
  status: z.string().max(128),
  review: z.string().max(200_000),
  body: z.string().max(200_000).nullable().optional(),
  prState: z.string().max(128),
  baseRef: z.string().max(500),
  headRef: z.string().max(500),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFiles: z.number().int().nonnegative(),
}).strip()

export function createDesktopReviews(options: DesktopApiOptions = {}) {
  return {
    async read(value: unknown) {
      const id = reviewId.parse(value)
      const token = (await (options.readToken ?? desktopAuth.token)())?.access_token
      if (!token || /\s/.test(token)) throw new Error("Sign in to view this pull request")
      const response = await (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/reviews/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(12_000),
      })
      if (!response.ok) throw new Error("Could not load this pull request")
      const text = await response.text()
      if (Buffer.byteLength(text) > 1_000_000) throw new Error("Pull request exceeds the desktop display limit")
      const review = reviewSchema.parse(JSON.parse(text))
      if (review.id !== id) throw new Error("Pull request identity mismatch")
      return review
    },
  }
}

export const desktopReviews = createDesktopReviews()
