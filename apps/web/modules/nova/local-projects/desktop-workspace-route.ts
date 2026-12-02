import { desktopBindRequestSchema as bindLocalWorktreeSchema, type DesktopBinding } from "@super/nova/desktop"

type Context = { params: Promise<{ sessionId: string }> }

export function createDesktopWorkspaceHandlers(dependencies: {
  getUser: (authorization: string | null) => Promise<{ id: string } | null>
  getBinding: (userId: string, sessionId: string) => Promise<DesktopBinding | null>
  bind: (userId: string, sessionId: string, binding: DesktopBinding) => Promise<DesktopBinding>
  errorStatus: (error: unknown) => number | null
}) {
  async function handle(request: Request, context: Context, write: boolean) {
    const user = await dependencies.getUser(request.headers.get("authorization"))
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
    const { sessionId } = await context.params
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return Response.json({ error: "Invalid session" }, { status: 400 })
    try {
      if (!write) return Response.json({ binding: await dependencies.getBinding(user.id, sessionId) }, { headers: { "Cache-Control": "no-store" } })
      let input: unknown
      try { input = await request.json() } catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }) }
      const parsed = bindLocalWorktreeSchema.safeParse(input)
      if (!parsed.success) return Response.json({ error: "Invalid binding" }, { status: 400 })
      return Response.json({ binding: await dependencies.bind(user.id, sessionId, parsed.data.binding) }, { headers: { "Cache-Control": "no-store" } })
    } catch (error) {
      const status = dependencies.errorStatus(error)
      if (status) return Response.json({ error: "Workspace binding changed or is unavailable" }, { status })
      return Response.json({ error: "Workspace unavailable" }, { status: 503 })
    }
  }

  return {
    GET: (request: Request, context: Context) => handle(request, context, false),
    POST: (request: Request, context: Context) => handle(request, context, true),
  }
}
