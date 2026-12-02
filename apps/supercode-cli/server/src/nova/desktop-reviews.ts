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

const fileCount = z.number().int().nonnegative().max(2_147_483_647)
const reviewFileSchema = z.object({
  filename: z.string().min(1).max(4_096),
  previousFilename: z.string().max(4_096).nullish().transform((value) => value ?? null),
  status: z.string().min(1).max(64),
  additions: fileCount,
  deletions: fileCount,
  changes: fileCount,
  patch: z.string().max(200_000).nullish().transform((value) => value ?? null),
}).strip()
const filesSchema = z.array(reviewFileSchema).max(500)

async function readBoundedJson(response: Response, limit: number): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Pull request response is empty")
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new Error("Pull request exceeds the desktop display limit")
      }
      chunks.push(value)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"))
    } catch {
      throw new Error("Pull request response is invalid")
    }
  } finally {
    reader.releaseLock()
  }
}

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
      const review = reviewSchema.parse(await readBoundedJson(response, 1_000_000))
      if (review.id !== id) throw new Error("Pull request identity mismatch")
      return review
    },
    async files(value: unknown) {
      const id = reviewId.parse(value)
      const token = (await (options.readToken ?? desktopAuth.token)())?.access_token
      if (typeof token !== "string" || !token || /\s/.test(token)) throw new Error("Sign in to view changed files")
      const response = await (options.fetcher ?? fetch)(`https://nova.supercodeai.tech/api/desktop/reviews/${encodeURIComponent(id)}/files`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.timeout(12_000),
      })
      if (response.status === 401) throw new Error("Sign in again to view changed files")
      if (response.status === 403) throw new Error("You do not have access to these changed files")
      if (response.status === 404) throw new Error("Pull request not found or no longer accessible")
      if (!response.ok) throw new Error("Could not load changed files. Check your GitHub connection and retry.")
      const parsed = filesSchema.safeParse(await readBoundedJson(response, 5_000_000))
      if (!parsed.success) throw new Error("Changed files are invalid or exceed the desktop display limit")
      return { files: parsed.data, limit: 500, limitReached: parsed.data.length === 500 }
    },
  }
}

export const desktopReviews = createDesktopReviews()
