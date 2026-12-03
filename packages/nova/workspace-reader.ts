/** Serves only read requests for the exact workspace bound to this turn. */
export async function serveWorkspaceReads(input: {
  sessionId: string
  workspaceId: string
  runId: () => string | null | undefined
  signal: AbortSignal
  request: (path: string, init?: RequestInit) => Promise<Response>
  files: () => Promise<string[]>
  read: (path: string) => Promise<string>
}) {
  while (!input.signal.aborted) {
    const runId = input.runId()
    try {
      if (runId) {
        const path = `/sessions/${encodeURIComponent(input.sessionId)}/workspace-reads`
        const response = await input.request(`${path}?runId=${encodeURIComponent(runId)}`, { signal: input.signal })
        if (response.ok) {
          const body = await response.json() as { requests: Array<{ id: string; toolName: string; arguments: { workspaceId: string; path?: string; query?: string; offset?: number; limit?: number; startLine?: number; maxLines?: number } }> }
          for (const item of body.requests) {
            if (input.signal.aborted) return
            if (item.arguments.workspaceId !== input.workspaceId) throw new Error("Workspace identity changed")
            let result: Record<string, unknown>
            try {
              if (item.toolName === "list_files") {
                const paths = (await input.files()).filter((path) => !item.arguments.query || path.toLowerCase().includes(item.arguments.query.toLowerCase()))
                const offset = item.arguments.offset ?? 0
                const selected: string[] = []
                let chars = 0
                for (const path of paths.slice(offset, offset + (item.arguments.limit ?? 100))) {
                  const size = JSON.stringify(path).length + 1
                  if (chars + size > 16_000) break
                  selected.push(path)
                  chars += size
                }
                result = { paths: selected, totalPaths: paths.length, nextOffset: offset + selected.length < paths.length ? offset + selected.length : null }
              }
              else if (item.toolName === "read_file" && typeof item.arguments.path === "string") {
                const lines = (await input.read(item.arguments.path)).split("\n")
                const start = (item.arguments.startLine ?? 1) - 1
                const selected: string[] = []
                let chars = 0
                for (const line of lines.slice(start, start + (item.arguments.maxLines ?? 120))) {
                  const size = JSON.stringify(line).length + 2
                  if (chars + size > 16_000) break
                  selected.push(line)
                  chars += size
                }
                if (!selected.length && start < lines.length) throw new Error("Line exceeds read limit")
                result = { path: item.arguments.path, content: selected.join("\n"), startLine: start + 1, totalLines: lines.length, nextLine: start + selected.length < lines.length ? start + selected.length + 1 : null }
              }
              else throw new Error("Unsupported workspace read")
            } catch {
              result = { successful: false, error: "Cannot read this path from the bound workspace" }
            }
            await input.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId, id: item.id, result }), signal: input.signal })
          }
        }
      }
    } catch {
      if (input.signal.aborted) return
    }
    if (input.signal.aborted) return
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); input.signal.removeEventListener("abort", done); resolve() }
      const timer = setTimeout(done, 750)
      input.signal.addEventListener("abort", done, { once: true })
    })
  }
}
