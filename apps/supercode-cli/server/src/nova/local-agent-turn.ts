import { spawn } from "node:child_process"
import { z } from "zod"
import { localAgentPath } from "./local-agents"
import { readLocalOpenCodeCatalog, parseOpenCodeEvent } from "./local-opencode"
import { localCursorTurn } from "./local-cursor"

const inputSchema = z.object({ provider: z.enum(["claude-code", "gemini-cli", "cursor-agent", "factory", "opencode"]), model: z.string().regex(/^[a-zA-Z0-9._:/-]+$/).max(256).optional(), content: z.string().trim().min(1).max(32000) }).strict()

export async function localAgentTurn(value: unknown, cwd: string, signal: AbortSignal, emit: (event: { type: "text"; content: string } | { type: "finish"; reason: "completed" | "failed" | "interrupted"; message?: string }) => void): Promise<void> {
  const input = inputSchema.parse(value)
  signal.throwIfAborted()
  if (input.model && (input.provider !== "opencode" || !(await readLocalOpenCodeCatalog()).models.some((model) => model.id === input.model))) throw new Error("OpenCode model unavailable. Refresh the local catalog.")
  signal.throwIfAborted()
  if (input.provider === "cursor-agent") return localCursorTurn(input.content, cwd, signal, emit)
  const executable = { "claude-code": "claude", "gemini-cli": "gemini", factory: "droid", opencode: "opencode" }[input.provider]
  const args = input.provider === "claude-code"
    ? ["--print", "--output-format", "text", "--permission-mode", "plan", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--setting-sources", "", "--disable-slash-commands", "--tools", "Read,Glob,Grep", "--", input.content]
    : input.provider === "factory" ? ["exec", "--output-format", "text", "--", input.content]
    : input.provider === "opencode" ? ["run", "--agent", "plan", "--format", "json", ...(input.model ? ["--model", input.model] : []), "--", input.content]
    : ["--approval-mode", "plan", "--output-format", "text", "--extensions", "", "--prompt", input.content]
  const child = spawn(executable, args, { cwd, env: { ...process.env, PATH: localAgentPath() }, shell: false, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "pipe"] })
  child.stdin.end()
  child.stderr.resume()
  let bytes = 0
  let failure: Error | undefined
  let buffer = ""
  const stop = () => {
    try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL") } catch { /* Already exited. */ }
  }
  const timer = setTimeout(stop, 180000)
  signal.addEventListener("abort", stop, { once: true })
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (content: string) => {
    bytes += Buffer.byteLength(content)
    if (bytes > 2097152) { failure = new Error("Local output exceeded limits"); stop(); return }
    try {
      if (input.provider !== "opencode") { emit({ type: "text", content }); return }
      buffer += content
      let newline: number
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (!line.trim()) continue
        const event = parseOpenCodeEvent(line)
        if (event.text) emit({ type: "text", content: event.text })
        if (event.error) { failure = new Error(event.error); emit({ type: "text", content: event.error }) }
      }
    } catch { failure = new Error("Invalid local agent output"); stop() }
  })
  try {
    const code = await new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("close", resolve) })
    emit({ type: "finish", reason: signal.aborted ? "interrupted" : code === 0 && !failure && !buffer.trim() ? "completed" : "failed" })
  } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); stop() }
}
