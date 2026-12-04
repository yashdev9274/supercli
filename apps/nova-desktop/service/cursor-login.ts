import { spawn, type ChildProcess } from "node:child_process"
import { stripVTControlCharacters } from "node:util"
import { findLocalAgentExecutable, localAgentPath } from "../../supercode-cli/server/src/nova/local-agents"

export function cursorLoginUrl(text: string): string | null {
  // Ink wraps the URL to terminal width, including in the middle of its query.
  // Only publish the completed CLI URL, never a valid-but-partial URL from a chunk.
  const unwrapped = stripVTControlCharacters(text).replace(/\r?\n[ \t]*/g, "")
  for (const candidate of unwrapped.match(/https:\/\/[^\s]+?\/loginDeepControl\?[^\s]*?redirectTarget=cli/g) ?? []) {
    try {
      const url = new URL(candidate)
      if (!["https://cursor.com", "https://www.cursor.com"].includes(url.origin) || url.username || url.password || url.hash) continue
      if (url.pathname !== "/loginDeepControl" || url.searchParams.get("mode") !== "login" || url.searchParams.get("redirectTarget") !== "cli") continue
      if (!/^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get("challenge") ?? "") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url.searchParams.get("uuid") ?? "")) continue
      return url.href
    } catch { /* Wait for a complete URL. */ }
  }
  return null
}

export function createCursorLogin() {
  let child: ChildProcess | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let state: "idle" | "pending" | "succeeded" | "failed" = "idle"
  let authUrl: string | null = null
  const status = () => ({ state, authUrl })
  const close = () => {
    const current = child
    child = null
    clearTimeout(timer)
    current?.kill()
    authUrl = null
    state = "idle"
  }
  return {
    status,
    close,
    async start() {
      const executable = await findLocalAgentExecutable("cursor-agent")
      if (!executable) throw new Error("Cursor Agent CLI is not installed")
      close()
      state = "pending"
      const current = spawn(executable, ["login"], { env: { ...process.env, PATH: localAgentPath(), NO_OPEN_BROWSER: "1", NO_COLOR: "1" }, shell: false, stdio: ["ignore", "pipe", "pipe"] })
      child = current
      let output = ""
      const consume = (chunk: Buffer) => {
        if (child !== current) return
        output = (output + chunk.toString()).slice(-16384)
        authUrl = cursorLoginUrl(output)
      }
      current.stdout?.on("data", consume)
      current.stderr?.on("data", consume)
      const finish = (success: boolean) => {
        if (child !== current) return
        child = null
        clearTimeout(timer)
        authUrl = null
        state = success ? "succeeded" : "failed"
      }
      current.once("error", () => finish(false))
      current.once("close", code => finish(code === 0))
      timer = setTimeout(() => { current.kill(); finish(false) }, 180000)
      return status()
    },
  }
}
