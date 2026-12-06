import type { HarnessStreamEvent } from "./client"

/** Bound the encoded reply, independent of the provider's token chunk size. */
export function createBridgeEventBuffer() {
  const events: HarnessStreamEvent[] = []
  let bytes = 2
  const encoder = new TextEncoder()
  return {
    events,
    push(part: HarnessStreamEvent) {
      const previous = events.at(-1)
      const merge = (part.type === "text" || part.type === "reasoning") && previous?.type === part.type
      const added = merge
        ? encoder.encode(JSON.stringify(part.content)).length - 2
        : encoder.encode(JSON.stringify(part)).length + (events.length ? 1 : 0)
      if (bytes + added > 4_000_000 || (!merge && events.length >= 10_000)) {
        throw new Error("Inference response exceeded bridge limits")
      }
      bytes += added
      if (merge && (previous.type === "text" || previous.type === "reasoning")) previous.content += part.content
      else events.push({ ...part })
    },
  }
}
