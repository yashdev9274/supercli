import { spawn } from "node:child_process"
import { findLocalAgentExecutable, localAgentPath } from "./local-agents"

type CursorEvent = { type: "text"; content: string } | { type: "finish"; reason: "completed" | "failed" | "interrupted"; message?: string }

export function cursorFailureMessage(output: string): string {
  if (/unauthenticated|not (?:logged|signed) in|authentication|unauthorized|login required|api.?key/i.test(output)) return "Cursor CLI authentication is required. In Settings → Models → Your connections, click Sign in to Cursor, or run cursor-agent login in a terminal."
  if (/rate.?limit|quota|usage.?limit|subscription/i.test(output)) return "Cursor account usage or model access is unavailable. Check your Cursor plan and usage, then retry."
  if (/permission|approval|not allowed|denied/i.test(output)) return "Cursor needs tool permission. Review your Cursor CLI permissions for this workspace, then retry."
  return "Cursor Agent failed. Check cursor-agent in a terminal for sign-in, model access, and workspace permissions."
}

// Consume complete assistant messages; result repeats the final answer in stream-json.
export function parseCursorEvent(line: string): { text?: string; result?: string; failed?: boolean } {
  const event = JSON.parse(line)
  if (event.type === "assistant" && Array.isArray(event.message?.content)) {
    return { text: event.message.content.filter((part: { type?: string; text?: unknown }) => part.type === "text" && typeof part.text === "string").map((part: { text: string }) => part.text).join("") }
  }
  if (event.type === "error" || event.type === "result" && (event.is_error === true || typeof event.subtype === "string" && event.subtype !== "success")) return { failed: true }
  if (event.type === "result" && typeof event.result === "string") return { result: event.result }
  return {}
}

export async function localCursorTurn(content: string, cwd: string, signal: AbortSignal, emit: (event: CursorEvent) => void, options: { executable?: string; timeoutMs?: number } = {}): Promise<void> {
  signal.throwIfAborted()
  const executable = options.executable ?? await findLocalAgentExecutable("cursor-agent")
  signal.throwIfAborted()
  if (!executable) {
    emit({ type: "finish", reason: "failed", message: "Cursor Agent CLI was not found. Install the Cursor CLI and run cursor-agent login, then refresh local agents in Nova." })
    return
  }
  // Use the CLI's existing account, default model and permission policy in the selected folder.
  const child = spawn(executable, ["--print", "--output-format", "stream-json", "--", content], {
    cwd, env: { ...process.env, PATH: localAgentPath(), NO_COLOR: "1" }, shell: false,
    detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
  })
  let buffer = ""
  let stderr = ""
  let bytes = 0
  let hasText = false
  let result: string | undefined
  let failed = false
  let message: string | undefined
  const stop = () => {
    try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL") } catch { /* The process group may already have exited. */ }
    try { child.kill("SIGKILL") } catch { /* Already exited. */ }
    // Descendants can inherit these descriptors; cancellation must not wait for
    // an inherited pipe to close before reporting that the turn was stopped.
    child.stdout.destroy()
    child.stderr.destroy()
  }
  const consume = (line: string) => {
    if (!line.trim()) return
    const event = parseCursorEvent(line)
    if (event.text) { hasText = true; emit({ type: "text", content: event.text }) }
    if (event.result !== undefined) result = event.result
    if (event.failed) { failed = true; message = cursorFailureMessage(line) }
  }
  const timer = setTimeout(() => { failed = true; message = "Cursor Agent timed out. Try a smaller request or retry."; stop() }, options.timeoutMs ?? 180000)
  signal.addEventListener("abort", stop, { once: true })
  if (signal.aborted) stop()
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => { stderr = (stderr + chunk).slice(-16384) })
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    bytes += Buffer.byteLength(chunk)
    if (bytes > 2097152) { failed = true; message = "Cursor output exceeded Nova’s limit."; stop(); return }
    try {
      buffer += chunk
      let newline: number
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        consume(line)
      }
    } catch { failed = true; message = "Invalid Cursor CLI output. Update Cursor Agent and retry."; stop() }
  })
  try {
    const code = await new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("close", resolve) })
    if (buffer.trim() && !failed) {
      try { consume(buffer) } catch { failed = true; message = "Invalid Cursor CLI output. Update Cursor Agent and retry." }
    }
    if (!hasText && result && !failed && code === 0 && !signal.aborted) emit({ type: "text", content: result })
    const reason = signal.aborted ? "interrupted" : code === 0 && !failed && (hasText || result) ? "completed" : "failed"
    emit({ type: "finish", reason, ...(reason === "failed" ? { message: message ?? cursorFailureMessage(stderr) } : {}) })
  } catch {
    emit({ type: "finish", reason: signal.aborted ? "interrupted" : "failed", message: "Could not start Cursor Agent. Refresh local agents and check the CLI installation." })
  } finally { clearTimeout(timer); signal.removeEventListener("abort", stop); stop() }
}
