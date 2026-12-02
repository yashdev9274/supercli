type CancellationRun = { id: string; status: string; cancellationAt: Date | null }
type Repository = {
  findRun(userId: string, sessionId: string, runId: string): Promise<CancellationRun | null>
  requestCancellation(userId: string, sessionId: string, runId: string): Promise<number>
}

const terminal = new Set(["completed", "cancelled", "failed"])
const idPattern = /^[A-Za-z0-9_-]{1,128}$/

export function watchCancellation(read: () => Promise<boolean>, interval = 2000) {
  const controller = new AbortController()
  let checking = false
  let stopped = false
  const check = async () => {
    if (checking || stopped || controller.signal.aborted) return
    checking = true
    try {
      if (await read() && !stopped) controller.abort(new Error("Cancellation requested"))
    } catch { /* An unavailable database does not establish a cancellation request. */ }
    finally { checking = false }
  }
  const timer = setInterval(() => { void check() }, interval)
  void check()
  return { signal: controller.signal, close() { stopped = true; clearInterval(timer) } }
}

/** A request is distinct from a terminal acknowledgement. */
export function createDesktopCancellationHandlers(dependencies: {
  getUser(authorization: string | null): Promise<{ id: string } | null>
  repository: Repository
}) {
  async function handle(request: Request, context: { params: Promise<{ sessionId: string; runId: string }> }, cancel: boolean) {
    try {
      const user = await dependencies.getUser(request.headers.get("authorization"))
      if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 })
      const { sessionId, runId } = await context.params
      if (!idPattern.test(sessionId) || !idPattern.test(runId)) return Response.json({ error: "Invalid run" }, { status: 400 })
      let run = await dependencies.repository.findRun(user.id, sessionId, runId)
      if (!run) return Response.json({ error: "Run not found" }, { status: 404 })
      if (cancel && !terminal.has(run.status) && !run.cancellationAt) {
        await dependencies.repository.requestCancellation(user.id, sessionId, runId)
        run = await dependencies.repository.findRun(user.id, sessionId, runId)
        if (!run) return Response.json({ error: "Run not found" }, { status: 404 })
      }
      return Response.json({ runId: run.id, status: run.status, cancellationRequested: Boolean(run.cancellationAt), terminal: terminal.has(run.status) }, { status: cancel && !terminal.has(run.status) ? 202 : 200, headers: { "Cache-Control": "no-store" } })
    } catch { return Response.json({ error: "Run status unavailable" }, { status: 503 }) }
  }
  return {
    GET: (request: Request, context: { params: Promise<{ sessionId: string; runId: string }> }) => handle(request, context, false),
    POST: (request: Request, context: { params: Promise<{ sessionId: string; runId: string }> }) => handle(request, context, true),
  }
}
