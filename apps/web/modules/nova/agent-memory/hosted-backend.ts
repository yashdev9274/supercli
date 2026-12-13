import Supermemory from "supermemory"
import type { AgentHistoryBackend, AgentMemoryMatch, MemoryDocumentState } from "./backend"

function client() {
  const apiKey = process.env.SUPERMEMORY_API_KEY?.trim()
  if (!apiKey) throw new Error("Hosted history search is not configured")
  return new Supermemory({ apiKey, timeoutInSeconds: 20, maxRetries: 0 })
}
function notFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "statusCode" in error && error.statusCode === 404
}

export function createHostedHistoryBackend(createClient: () => Supermemory = client): AgentHistoryBackend {
  return {
  storage: "hosted",
  get configured() { return Boolean(process.env.SUPERMEMORY_API_KEY?.trim()) },
  async put(namespace, document) {
    // Stable caller ID + identical immutable content makes crash retries converge.
    // superrag keeps task history separate from learned facts/preferences.
    const result = await createClient().add(namespace, { ...document, taskType: "superrag" })
    if (result.status === "failed") await createClient().documents.update(namespace, document.id, { content: document.content, metadata: document.metadata })
    return { id: result.id }
  },
  async state(namespace, id): Promise<MemoryDocumentState> {
    try {
      const document = await createClient().documents.get(namespace, id)
      return document.system.status === "done" ? "indexed" : document.system.status === "failed" ? "failed" : "processing"
    } catch (error) { if (notFound(error)) return "missing"; throw error }
  },
  async remove(namespace, id) {
    const result = await createClient().documents.delete(namespace, { ids: [id] })
    if (result.errors.length) {
      // Confirm missing IDs rather than treating a partial-delete response as success.
      if (await this.state(namespace, id) !== "missing") throw new Error("Hosted history deletion is not confirmed")
    }
  },
  async search(namespace, query, limit): Promise<AgentMemoryMatch[]> {
    const result = await createClient().search(namespace, { query, limit, searchMode: "chunks", include: { documents: true } })
    return result.results.map((item) => ({ id: item.id, content: item.chunk ?? "", metadata: item.metadata, similarity: item.similarity, documentId: item.included?.document?.id })).filter((item) => item.content)
  },
  async clear(namespace) {
    try { const result = await createClient().namespaces.delete(namespace); if (result.status !== "deleted") throw new Error("Hosted namespace erasure is not confirmed") }
    catch (error) { if (!notFound(error)) throw error }
  },
}
}

export const hostedHistoryBackend = createHostedHistoryBackend()
