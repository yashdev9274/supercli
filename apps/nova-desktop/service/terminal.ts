import { spawn } from "node:child_process"
import { lstat } from "node:fs/promises"
import { z } from "zod"

export const terminalRequestSchema = z.object({
  workspaceId: z.string().min(1).max(128).optional(),
  folderId: z.string().uuid().optional(),
}).strict().refine(
  (value) => (value.workspaceId ? 1 : 0) + (value.folderId ? 1 : 0) === 1,
  { message: "Choose exactly one terminal target" },
)

type TerminalCandidate = {
  name: string
  command: string
  args: (path: string) => string[]
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

function shellCommand(path: string): string {
  const shell = process.env.SHELL || "/bin/sh"
  return `cd ${shellQuote(path)} && exec ${shell} -l`
}

function terminalCandidates(platform: NodeJS.Platform): TerminalCandidate[] {
  if (platform === "darwin") {
    return [
      { name: "Terminal", command: "/usr/bin/open", args: (path) => ["-a", "Terminal", path] },
    ]
  }
  if (platform === "win32") {
    return [
      { name: "Windows Terminal", command: "wt.exe", args: (path) => ["-d", path] },
      { name: "Command Prompt", command: "cmd.exe", args: (path) => ["/c", "start", "Nova Terminal", "/D", path, "cmd.exe"] },
    ]
  }
  return [
    { name: "GNOME Terminal", command: "gnome-terminal", args: (path) => ["--working-directory", path] },
    { name: "Konsole", command: "konsole", args: (path) => ["--workdir", path] },
    { name: "XFCE Terminal", command: "xfce4-terminal", args: (path) => ["--working-directory", path] },
    { name: "Alacritty", command: "alacritty", args: (path) => ["--working-directory", path] },
    { name: "Kitty", command: "kitty", args: (path) => ["--directory", path] },
    { name: "Tilix", command: "tilix", args: (path) => [`--working-directory=${path}`] },
    { name: "xterm", command: "xterm", args: (path) => ["-e", "/bin/sh", "-c", shellCommand(path)] },
    { name: "Default terminal", command: "x-terminal-emulator", args: (path) => ["-e", "/bin/sh", "-c", shellCommand(path)] },
  ]
}

function trySpawn(candidate: TerminalCandidate, path: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(candidate.command, candidate.args(path), {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      })
    } catch {
      resolve(false)
      return
    }
    child.once("error", () => resolve(false))
    child.once("spawn", () => {
      child.unref()
      resolve(true)
    })
  })
}

export async function openSystemTerminal(path: string): Promise<{ ok: true; path: string; app: string }> {
  const stat = await lstat(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Terminal target is not a directory")
  const platform = process.platform
  const candidates = terminalCandidates(platform)
  for (const candidate of candidates) {
    if (await trySpawn(candidate, path)) return { ok: true, path, app: candidate.name }
  }
  const os = platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux"
  throw new Error(`No usable terminal emulator was found on this ${os} system`)
}
