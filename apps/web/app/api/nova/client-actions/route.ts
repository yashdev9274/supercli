import { auth } from "@super/auth/server"
import { NextResponse } from "next/server"
import { z } from "zod"

import { getReview, getReviews, getPrDiffFiles, queueReview } from "@/modules/dashboard/actions"
import { getConnectedRepos } from "@/modules/dashboard/actions/analytics"

export const runtime = "nodejs"
export const maxDuration = 600

const inputSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("getConnectedRepos"), args: z.tuple([]) }).strict(),
  z.object({ name: z.literal("getReviews"), args: z.tuple([z.string().max(512).nullable().optional()]) }).strict(),
  ...["getReview", "getPrDiffFiles", "queueReview"].map(name => z.object({ name: z.literal(name), args: z.tuple([z.string().min(1).max(512)]) }).strict()),
])

/** HTTP transport for existing authenticated server actions; business logic stays shared. */
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (Number(request.headers.get("content-length") ?? 0) > 4096) return NextResponse.json({ error: "Request too large" }, { status: 413 })
  const input = inputSchema.safeParse(await request.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: "Invalid action" }, { status: 400 })
  try {
    const { name, args } = input.data
    const result = name === "getConnectedRepos" ? await getConnectedRepos()
      : name === "getReviews" ? await getReviews(args[0] ?? undefined)
      : name === "getReview" ? await getReview(args[0]!)
      : name === "getPrDiffFiles" ? await getPrDiffFiles(args[0]!)
      : await queueReview(args[0]!)
    return NextResponse.json({ result }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ error: "Nova action failed" }, { status: 502 })
  }
}
