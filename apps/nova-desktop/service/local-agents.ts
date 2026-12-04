import { z } from "zod"
import { localAgentTurn } from "../../supercode-cli/server/src/nova/local-agent-turn"

const inputSchema = z.object({
  provider: z.enum(["claude-code", "gemini-cli", "cursor-agent", "factory", "opencode"]),
  content: z.string().trim().min(1).max(32000),
  model: z.string().regex(/^[a-zA-Z0-9._:/-]+$/).max(256).optional(),
  workspaceId: z.string().min(1).max(256).optional(),
}).strict()

export function createDesktopAgentTurns(workspace: (id?: string) => Promise<string>, turn = localAgentTurn) {
  let active: AbortController | null = null
  return {
    close() { active?.abort() },
    async run(value: unknown, signal: AbortSignal): Promise<Response> {
      const parsed = inputSchema.safeParse(value)
      if (!parsed.success) return Response.json({ error: "Invalid local agent request" }, { status: 400 })
      if (active) return Response.json({ error: "A local agent is already running. Stop it before starting another request." }, { status: 409 })
      const abort = new AbortController()
      active = abort
      const cancel = () => abort.abort()
      signal.addEventListener("abort", cancel, { once: true })
      if (signal.aborted) cancel()
      let cwd: string
      try { cwd = await workspace(parsed.data.workspaceId) } catch {
        active = null
        signal.removeEventListener("abort", cancel)
        return Response.json({ error: "The selected local workspace is unavailable. Reopen the project and retry." }, { status: 409 })
      }
      const { workspaceId: _, ...input } = parsed.data
      const encoder = new TextEncoder()
      let terminal = false
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const emit: Parameters<typeof localAgentTurn>[3] = (event) => {
            if (terminal || abort.signal.aborted) return
            if ((controller.desiredSize ?? 0) < 0) { cancel(); return }
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
            if (event.type === "finish") terminal = true
          }
          void turn(input, cwd, abort.signal, emit).catch(() => {
            emit({ type: "finish", reason: "failed", message: "The local agent could not start. Check its CLI installation and sign-in." })
          }).finally(() => {
            active = null
            signal.removeEventListener("abort", cancel)
            try { controller.close() } catch { /* Reader cancelled. */ }
          })
        },
        cancel() { terminal = true; cancel() },
      }, new ByteLengthQueuingStrategy({ highWaterMark: 262144 }))
      return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } })
    },
  }
}
