import { auth } from "@/lib/auth"
import { getGithubTokenForUser } from "@/modules/github/lib/github"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const origin = request.headers.get("origin")
  if (!origin || origin !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Invalid request origin." }, { status: 403 })
  }

  const session = await auth.api.getSession({ headers: request.headers })
  if (!session?.user) {
    return Response.json({ error: "Sign in with GitHub to star the repository." }, { status: 401 })
  }

  try {
    const token = await getGithubTokenForUser(session.user.id)
    const response = await fetch("https://api.github.com/user/starred/yashdev9274/superCli", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Length": "0",
      },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    })
    if (!response.ok) throw new Error("GitHub rejected the star request")
    return Response.json({ starred: true }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return Response.json({ error: "Could not star the repository. Check your GitHub connection and try again, or star it on GitHub." }, { status: 502, headers: { "Cache-Control": "no-store" } })
  }
}
