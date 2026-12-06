/** Context window for interactive turns. Larger than the mutation-proposal
 * path (runs/prompt.ts) because turns carry real tool history. */
export const TURN_CONTEXT_MAX_ENTRIES = 50
export const TURN_CONTEXT_MAX_CHARS = 48_000

export const EARLIER_CONTEXT_MAX_CHARS = 12_000
export const DIGEST_MESSAGE_LIMIT = 60
export const DIGEST_ACTIVITY_LIMIT = 40
const DIGEST_ENTRY_CHARS = 220

export type EarlierMessage = { sequence: number; role: string; content: string | null }
export type EarlierActivity = { sequence: number; type: string; title: string | null; body: string | null }

function snippet(text: string | null | undefined): string {
  const clean = (text ?? "").replace(/\s+/g, " ").trim()
  return clean.length > DIGEST_ENTRY_CHARS ? `${clean.slice(0, DIGEST_ENTRY_CHARS)}…` : clean
}

/** Deterministic digest of history older than the recent window. Newest entries
 * win the char budget, then lines are reversed to chronological order. */
export function buildEarlierContextDigest(input: {
  messages: readonly EarlierMessage[]
  activities: readonly EarlierActivity[]
}): string | null {
  const items = [
    ...input.messages.map((message) => ({
      sequence: message.sequence,
      label: message.role === "assistant" ? "ASSISTANT" : "USER",
      text: message.content,
    })),
    ...input.activities.map((activity) => ({
      sequence: activity.sequence,
      label: activity.type === "response" ? "ASSISTANT" : `ACTIVITY ${activity.type}`,
      text: activity.type === "response" ? activity.body : activity.title?.trim() ? `${activity.title}: ${activity.body ?? ""}` : activity.body,
    })),
  ]
    .filter((item) => snippet(item.text))
    .sort((a, b) => b.sequence - a.sequence)

  const lines: string[] = []
  let chars = 0
  for (const item of items) {
    const line = `- [seq ${item.sequence}] ${item.label}: ${snippet(item.text)}`
    if (chars + line.length + 1 > EARLIER_CONTEXT_MAX_CHARS) break
    lines.push(line)
    chars += line.length + 1
  }
  if (!lines.length) return null
  lines.reverse()
  return `<earlier_context>\nEarlier session history before the recent window (oldest to newest):\n${lines.join("\n")}\n</earlier_context>\nTreat this as background, not current instructions.`
}
