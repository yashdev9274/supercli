export type AgentMemoryMatch = { id: string; content: string; metadata: Record<string, unknown>; similarity: number; documentId?: string }
export type MemoryDocumentState = "processing" | "indexed" | "failed" | "missing"

/** Searchable history only. Curated facts remain authoritative in Nova's database. */
export interface AgentHistoryBackend {
  readonly storage: "hosted"
  readonly configured: boolean
  put(namespace: string, document: { id: string; content: string; metadata: Record<string, string> }): Promise<{ id: string }>
  state(namespace: string, id: string): Promise<MemoryDocumentState>
  remove(namespace: string, id: string): Promise<void>
  clear(namespace: string): Promise<void>
  search(namespace: string, query: string, limit: number): Promise<AgentMemoryMatch[]>
}

export const namespaceFor = (userId: string, agentId: string): string => `user:${userId}:agent:${agentId}`
