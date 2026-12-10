import type { TimelineMessage } from "./types"

type HistoryStorage = Pick<Storage, "getItem" | "setItem">
const MAX_MESSAGES = 100
const MAX_CHARS = 2_000_000

function validMessage(value: unknown, sessionId: string): value is TimelineMessage {
  if (!value || typeof value !== "object") return false
  const message = value as Partial<TimelineMessage>
  return message.kind === "message" && message.sessionId === sessionId
    && typeof message.id === "string" && typeof message.content === "string"
    && ["user", "assistant"].includes(message.role ?? "")
    && Number.isSafeInteger(message.sequence) && typeof message.createdAt === "string"
    && (message.surfaceId === null || typeof message.surfaceId === "string")
    && (message.senderId === null || typeof message.senderId === "string")
    && (message.senderType === null || typeof message.senderType === "string")
}

/** Account/session scoped. Stored locally only; this is not a server sync queue. */
export function createLocalAgentHistory(storage: () => HistoryStorage | null) {
  const histories = new Map<string, TimelineMessage[]>()
  const keyFor = (userId: string, sessionId: string) => `nova:local-agent-history:${encodeURIComponent(userId)}:${encodeURIComponent(sessionId)}`
  function read(userId: string, sessionId: string): TimelineMessage[] {
    const key = keyFor(userId, sessionId)
    if (histories.has(key)) return histories.get(key)!
    let messages: TimelineMessage[] = []
    try {
      const raw = storage()?.getItem(key)
      const parsed: unknown = raw && raw.length <= MAX_CHARS ? JSON.parse(raw) : null
      if (Array.isArray(parsed) && parsed.every((message) => validMessage(message, sessionId))) messages = parsed.slice(-MAX_MESSAGES)
    } catch { /* A corrupt/unavailable cache must not prevent opening a thread. */ }
    histories.set(key, messages)
    return messages
  }
  return {
    read,
    append(userId: string, message: TimelineMessage): boolean {
      const key = keyFor(userId, message.sessionId)
      const messages = [...read(userId, message.sessionId).filter((entry) => entry.id !== message.id), message].slice(-MAX_MESSAGES)
      histories.set(key, messages)
      try {
        const target = storage()
        if (!target) return false
        // Bound storage without truncating message content. Never discard the latest message.
        let encoded = JSON.stringify(messages)
        while (encoded.length > MAX_CHARS && messages.length > 1) {
          messages.shift()
          encoded = JSON.stringify(messages)
        }
        if (encoded.length > MAX_CHARS) return false
        target.setItem(key, encoded)
        return true
      } catch { return false }
    },
  }
}
