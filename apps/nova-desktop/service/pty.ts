import type { Server, ServerWebSocket, WebSocketHandler } from "bun"
import { z } from "zod"

const spawnSchema = z.object({
  type: z.literal("spawn"),
  cols: z.number().int().min(2).max(1000),
  rows: z.number().int().min(1).max(500),
  workspaceId: z.string().min(1).max(128).optional(),
  folderId: z.string().uuid().optional(),
}).strict().refine(
  (value) => (value.workspaceId ? 1 : 0) + (value.folderId ? 1 : 0) === 1,
  { message: "Choose exactly one terminal target" },
)

const resizeSchema = z.object({
  type: z.literal("resize"),
  cols: z.number().int().min(2).max(1000),
  rows: z.number().int().min(1).max(500),
}).strict()

const killSchema = z.object({ type: z.literal("kill") }).strict()

type ResolvePath = (input: unknown) => Promise<string>

type PtySession = {
  write: (data: Uint8Array) => void
  resize: (cols: number, rows: number) => void
  kill: () => void
}

function control(message: unknown): Record<string, unknown> | null {
  if (typeof message !== "string") return null
  try {
    const value = JSON.parse(message)
    return value && typeof value === "object" ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

function shellArgv(): { command: string; args: string[] } {
  if (process.platform === "win32") {
    return { command: process.env.COMSPEC || "cmd.exe", args: [] }
  }
  return { command: process.env.SHELL || "/bin/sh", args: ["-l"] }
}

export function createTerminalBridge(resolvePath: ResolvePath) {
  const sessions = new Map<ServerWebSocket<unknown>, PtySession>()

  function send(ws: ServerWebSocket<unknown>, value: unknown) {
    try { ws.send(JSON.stringify(value)) } catch { /* socket already gone */ }
  }

  function drop(ws: ServerWebSocket<unknown>) {
    const session = sessions.get(ws)
    if (!session) return
    sessions.delete(ws)
    session.kill()
  }

  async function spawn(ws: ServerWebSocket<unknown>, input: z.infer<typeof spawnSchema>) {
    let path: string
    try {
      path = await resolvePath({ workspaceId: input.workspaceId, folderId: input.folderId })
    } catch (cause) {
      send(ws, { type: "error", message: cause instanceof Error ? cause.message : "Terminal target is unavailable" })
      try { ws.close(1008, "spawn failed") } catch { /* ignore */ }
      return
    }
    if (sessions.has(ws)) return
    const { command, args } = shellArgv()
    let proc: Bun.Subprocess
    try {
      proc = Bun.spawn([command, ...args], {
        cwd: path,
        env: { ...process.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
        terminal: {
          cols: input.cols,
          rows: input.rows,
          name: "xterm-256color",
          data: (_terminal, data) => {
            try { ws.send(data) } catch { /* socket already gone */ }
          },
        },
      })
    } catch (cause) {
      send(ws, { type: "error", message: cause instanceof Error ? cause.message : "Could not start the shell" })
      try { ws.close(1011, "spawn failed") } catch { /* ignore */ }
      return
    }
    const terminal = proc.terminal
    if (!terminal) {
      try { proc.kill() } catch { /* ignore */ }
      send(ws, { type: "error", message: "PTY unavailable in this runtime" })
      try { ws.close(1011, "no pty") } catch { /* ignore */ }
      return
    }
    const session: PtySession = {
      write: (data) => { try { terminal.write(data) } catch { /* closed */ } },
      resize: (cols, rows) => { try { terminal.resize(cols, rows) } catch { /* closed */ } },
      kill: () => {
        try { terminal.close() } catch { /* ignore */ }
        try { proc.kill() } catch { /* ignore */ }
      },
    }
    sessions.set(ws, session)
    send(ws, { type: "ready", cols: input.cols, rows: input.rows })
    void proc.exited.then((code) => {
      if (sessions.get(ws) === session) sessions.delete(ws)
      send(ws, { type: "exit", code })
      try { ws.close(1000, "shell exited") } catch { /* ignore */ }
    }).catch(() => {})
  }

  const websocket: WebSocketHandler<unknown> = {
    message(ws, message) {
      const session = sessions.get(ws)
      if (!session) {
        if (typeof message === "string") {
          const parsed = control(message)
          if (!parsed || parsed.type !== "spawn") return
          const spawnInput = spawnSchema.safeParse(parsed)
          if (!spawnInput.success) {
            send(ws, { type: "error", message: spawnInput.error.issues[0]?.message ?? "Invalid terminal request" })
            try { ws.close(1008, "invalid spawn") } catch { /* ignore */ }
            return
          }
          void spawn(ws, spawnInput.data)
        }
        return
      }
      if (typeof message !== "string") {
        session.write(new Uint8Array(message.buffer, message.byteOffset, message.byteLength))
        return
      }
      const parsed = control(message)
      if (!parsed) return
      if (parsed.type === "resize") {
        const resize = resizeSchema.safeParse(parsed)
        if (resize.success) session.resize(resize.data.cols, resize.data.rows)
      } else if (killSchema.safeParse(parsed).success) {
        drop(ws)
        try { ws.close(1000, "killed") } catch { /* ignore */ }
      }
    },
    close(ws) {
      drop(ws)
    },
  }

  return {
    upgrade(request: Request, server: Server<unknown>) {
      try {
        return server.upgrade(request, { data: { kind: "nova-terminal" } })
      } catch {
        return false
      }
    },
    websocket,
    closeAll() {
      for (const session of sessions.values()) session.kill()
      sessions.clear()
    },
  }
}
