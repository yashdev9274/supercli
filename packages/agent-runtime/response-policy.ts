export type ResponsePolicy = {
  kind: "quick" | "research" | "task"
  publicLookup: boolean
  rounds: number
  toolCalls: number
  instruction: string
}

/** Classify only the user's request, never quoted code or retrieved context. */
export function responsePolicy(message: string, mode: string): ResponsePolicy {
  const hasContext = /<nova_|\[Nova agent mode\]|GitHub execution source:/i.test(message)
  const request = (message.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, "").split(/<nova_|\[Nova agent mode\]|GitHub execution source:/i)[0] ?? "").trim()
  const publicLookup = !hasContext
    && /^(?:please\s+)?(?:web\s+search\b|search\s+(?:the\s+)?web\b|research\b|look\s+up\b)/i.test(request)
    && !/\b(my|our|connected|workspace|repository|repo|codebase|files?|browser|slack|notion|linear|calendar)\b/i.test(request)
    && !/\b(?:then|and)\s+(?:implement|build|create|fix|edit|update|delete|deploy|apply)\b/i.test(request)
  const detailed = /\b(deep\s+research|in[- ]depth|comprehensive|exhaustive|thorough|due\s+diligence|detailed\s+(?:research|report|analysis)|full\s+report|delegate|subagents?|parallel\s+(?:agents?|workers?|research))\b/i.test(request)
  const scope = "Stay within the user's requested scope. Do not add pricing, funding, founders, reviews, compliance, or competitors unless asked or essential to the answer."
  if (publicLookup && detailed) return {
    kind: "research", publicLookup, rounds: 12, toolCalls: 24,
    instruction: `Research the requested question thoroughly, prioritizing primary sources. Batch independent reads, stop when the requested facts are supported, and cite sources. ${scope}`,
  }
  if (!detailed && (publicLookup || mode === "chat" && !hasContext)) return {
    kind: "quick", publicLookup, rounds: 3, toolCalls: 4,
    instruction: `Answer promptly and directly. For a routine web lookup, start with one search returning 3–5 useful results. Read at most two primary pages only if search evidence is insufficient. Use at most two rounds of tools and four tool calls total, then answer from the evidence already collected. Do not create a plan, TODO list, or delegate routine lookups. If a page is blocked, use available evidence and name the gap; do not chase mirrors or launch a broad investigation. Keep progress to one short practical sentence when needed. The final answer should be concise by default, with the key findings, source links, and material limitations. ${scope}`,
  }
  return {
    kind: "task", publicLookup, rounds: 30, toolCalls: 200,
    instruction: `Complete the requested task with the smallest useful sequence of actions. Batch independent reads, avoid repeated planning and checks, and stop once the requested work and relevant verification are complete. Keep progress updates short and describe only meaningful changes or findings. ${scope}`,
  }
}
