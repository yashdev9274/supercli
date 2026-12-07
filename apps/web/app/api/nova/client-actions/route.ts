import { auth } from "@super/auth/server"
import { NextResponse } from "next/server"
import { z } from "zod"

import { getReview, getReviews, getPrDiffFiles, queueReview, getPrGithubDetails, commentOnPullRequest } from "@/modules/dashboard/actions"
import { getConnectedRepos } from "@/modules/dashboard/actions/analytics"

export const runtime = "nodejs"
export const maxDuration = 600

const inputSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("getConnectedRepos"), args: z.tuple([]) }).strict(),
  z.object({ name: z.literal("getReviews"), args: z.tuple([z.string().max(512).nullable().optional()]) }).strict(),
  z.object({ name: z.literal("commentOnPullRequest"), args: z.tuple([z.string().min(1).max(512), z.string().trim().min(1).max(65536)]) }).strict(),
  ...["getReview", "getPrDiffFiles", "getPrGithubDetails", "queueReview"].map(name => z.object({ name: z.literal(name), args: z.tuple([z.string().min(1).max(512)]) }).strict()),
])

/** HTTP transport for existing authenticated server actions; business logic stays shared. */
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (Number(request.headers.get("content-length") ?? 0) > 270000) return NextResponse.json({ error: "Request too large" }, { status: 413 })
  const input = inputSchema.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: "Invalid action" }, { status: 400 })
  try {
    const { name, args } = input.data
    const result = name === "getConnectedRepos" ? await getConnectedRepos()
      : name === "getReviews" ? await getReviews(args[0] ?? undefined)
      : name === "getReview" ? await getReview(args[0]!)
      : name === "getPrDiffFiles" ? await getPrDiffFiles(args[0]!)
      : name === "getPrGithubDetails" ? await getPrGithubDetails(args[0]!)
      : name === "commentOnPullRequest" ? await commentOnPullRequest(args[0]!, args[1]!)
      : await queueReview(args[0]!)
    return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("[nova/client-actions] action failed", input.data.name, error)
    const message = input.data.name === "getPrGithubDetails" || input.data.name === "commentOnPullRequest"
      ? "Could not access this pull request on GitHub. Check your GitHub connection and repository permissions, then retry."
      : "Nova action failed"
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
