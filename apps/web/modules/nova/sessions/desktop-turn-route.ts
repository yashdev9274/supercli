import { desktopTurnSchema } from "@super/nova/desktop"

import { assertWorktreeContext } from "../local-projects/worktree-context"
import type { runWebTurn } from "./turn"

export function createDesktopTurnHandler(dependencies: {
  getUser: (authorization: string | null) => Promise<{ id: string } | null>
  getBinding: (userId: string, sessionId: string) => Promise<{ sourceRef: string; baseSha: string } | null>
  runTurn: (input: Parameters<typeof runWebTurn>[0]) => AsyncIterable<unknown>
}) {
  /** Desktop bearer authentication with the same cloud chat engine as Nova Web. */
  return async function POST(request: Request, context: { params: Promise<{ sessionId: string }> }) {
    const authorization = request.headers.get("authorization")
    const user = await dependencies.getUser(authorization)
    if (!user || !authorization?.startsWith("Bearer ")) return Response.json({ error: "Unauthorized" }, { status: 401 })
    const { sessionId } = await context.params
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return Response.json({ error: "Invalid session" }, { status: 400 })
    let input: unknown
    try { input = await request.json() } catch { return Response.json({ error: "Invalid request" }, { status: 400 }) }
    const parsed = desktopTurnSchema.safeParse(input)
    if (!parsed.success) return Response.json({ error: "Invalid turn" }, { status: 400 })
    try { assertWorktreeContext(await dependencies.getBinding(user.id, sessionId), parsed.data.localWorktree) }
    catch { return Response.json({ error: "This thread requires its local workspace" }, { status: 409 }) }

    const encoder = new TextEncoder()
    const cancellation = new AbortController()
    let cancelled = false
    const stream = new ReadableStream({
      cancel() { cancelled = true; cancellation.abort() },
      async start(controller) {
        const write = (event: unknown) => { if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)) }
        try {
          for await (const event of dependencies.runTurn({
            userId: user.id, sessionId, content: parsed.data.content,
            clientMessageId: parsed.data.clientMessageId, model: parsed.data.model,
            provider: "supercode", mode: "chat", harnessToken: authorization.slice(7).trim(),
            localWorktree: parsed.data.localWorktree,
            localAttachments: parsed.data.localAttachments,
            signal: AbortSignal.any([request.signal, cancellation.signal]),
          })) write(event)
        } catch {
          write({ type: "error", message: "Nova could not complete this turn" })
          write({ type: "finish", reason: "error" })
        } finally { if (!cancelled) controller.close() }
      },
    })
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } })
  }
}
