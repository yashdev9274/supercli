import { constants } from "node:fs"
import { access, stat } from "node:fs/promises"
import { delimiter, isAbsolute, join } from "node:path"
import { homedir } from "node:os"

export function localAgentPath(): string {
  return [...new Set([...(process.env.PATH ?? "").split(delimiter), join(homedir(), ".local/bin"), join(homedir(), ".cursor/bin"), join(homedir(), ".bun/bin"), "/opt/homebrew/bin", "/usr/local/bin"].filter(isAbsolute))].join(delimiter)
}

const AGENTS = [
  { id: "codex", label: "Codex", executable: "codex" },
  { id: "claude-code", label: "Claude Code", executable: "claude" },
  { id: "gemini-cli", label: "Gemini CLI", executable: "gemini" },
  { id: "opencode", label: "OpenCode", executable: "opencode" },
  { id: "cursor-agent", label: "Cursor Agent", executable: "cursor-agent" },
  { id: "factory", label: "Factory Droid", executable: "droid" },
  { id: "antigravity", label: "Antigravity", executable: "antigravity" },
] as const

export async function findLocalAgentExecutable(executable: string, path = localAgentPath()): Promise<string | null> {
  const directories = path.split(delimiter).filter(isAbsolute)
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""]
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = join(directory, executable + extension)
      try {
        await access(candidate, constants.X_OK)
        if ((await stat(candidate)).isFile()) return candidate
      } catch { /* Continue searching PATH. */ }
    }
  }
  return null
}

// Discovery checks installation only; it does not execute binaries or infer login state.
export async function discoverLocalAgents(path = localAgentPath()) {
  const found = await Promise.all(AGENTS.map(async ({ id, label, executable }) => {
    return await findLocalAgentExecutable(executable, path) ? { id, label } : null
  }))
  return found.filter((agent): agent is NonNullable<typeof agent> => agent !== null)
}
