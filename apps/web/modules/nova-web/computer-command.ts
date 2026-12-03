export function computerUseCommand(content: string): { content: string } | null {
  const match = /^\/computer-use(?:\s+([\s\S]*))?$/i.exec(content.trim())
  if (!match) return null
  const task = match[1]?.trim()
  if (!task) throw new Error("Use /computer-use <task>, for example /computer-use inspect the open browser window")
  return { content: task }
}
