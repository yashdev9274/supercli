/** Only a leading, explicit save request is promoted to a preference. */
export function explicitAgentMemory(content: string): string | null {
  const match = /^\s*(?:please\s+)?(?:remember this|remember that|save this|keep this in mind)\b\s*[:,-]?\s*/i.exec(content)
  if (!match) return null
  const memory = content.slice(match[0].length).trim().slice(0, 4000)
  return memory || null
}
