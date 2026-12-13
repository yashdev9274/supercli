import { afterAll, beforeEach, expect, test } from "bun:test"
import Supermemory from "supermemory"
import { createHostedHistoryBackend } from "./hosted-backend"

const documents = new Map<string, { content: string; metadata: Record<string, string>; status: string }>()
const writes: Record<string, unknown>[] = []
let partialDelete = false
let namespaceDeleteStatus = "deleted"
const originalKey = process.env.SUPERMEMORY_API_KEY
const server = Bun.serve({ port: 0, async fetch(request) {
  expect(request.headers.get("authorization")).toBe("Bearer fixture-key")
  const path = decodeURIComponent(new URL(request.url).pathname)
  expect(path.startsWith("/ns/user:alice:agent:research/") || path === "/ns/user:alice:agent:research").toBe(true)
  if (path === "/ns/user:alice:agent:research" && request.method === "DELETE") return Response.json({ status: namespaceDeleteStatus })
  if (request.method === "GET") {
    const id = path.split("/").at(-1)!
    const document = documents.get(id)
    return document ? Response.json({ id, content: document.content, metadata: document.metadata, system: { status: document.status, dreamingStatus: "done" } }) : Response.json({ error: "Not found" }, { status: 404 })
  }
  const body = await request.json() as Record<string, unknown>
  if (path.endsWith("/search")) {
    expect(body).toMatchObject({ searchMode: "chunks", include: { documents: true } })
    return Response.json({ results: [{ id: "chunk", chunk: "Saved decision", metadata: { memoryLinkId: "job" }, similarity: 1, included: { document: { id: "stable-id" } } }] })
  }
  if (request.method === "DELETE") {
    const id = (body.ids as string[])[0]!
    if (!partialDelete) documents.delete(id)
    return Response.json({ count: partialDelete ? 0 : 1, errors: partialDelete ? [{ id, error: "Try later" }] : [] })
  }
  writes.push(body)
  const id = String(body.id)
  documents.set(id, { content: String(body.content), metadata: body.metadata as Record<string, string>, status: "queued" })
  return Response.json({ id, status: "queued" })
} })
const backend = createHostedHistoryBackend(() => new Supermemory({ apiKey: "fixture-key", baseUrl: server.url.toString(), maxRetries: 0 }))
beforeEach(() => { documents.clear(); writes.length = 0; partialDelete = false; namespaceDeleteStatus = "deleted"; process.env.SUPERMEMORY_API_KEY = "fixture-key" })
afterAll(() => { server.stop(true); if (originalKey === undefined) delete process.env.SUPERMEMORY_API_KEY; else process.env.SUPERMEMORY_API_KEY = originalKey })
const namespace = "user:alice:agent:research"

test("real SDK sends a stable caller ID and keeps history out of learned facts", async () => {
  expect(await backend.state(namespace, "stable-id")).toBe("missing")
  await backend.put(namespace, { id: "stable-id", content: "Saved decision", metadata: { memoryLinkId: "job" } })
  expect(writes[0]).toMatchObject({ id: "stable-id", taskType: "superrag", content: "Saved decision" })
  expect(await backend.state(namespace, "stable-id")).toBe("processing")
  documents.get("stable-id")!.status = "done"
  expect(await backend.state(namespace, "stable-id")).toBe("indexed")
  expect((await backend.search(namespace, "decision", 5))[0]).toMatchObject({ documentId: "stable-id", content: "Saved decision" })
})

test("partial remote deletion is not acknowledged as forgotten", async () => {
  documents.set("stable-id", { content: "Saved decision", metadata: {}, status: "done" })
  partialDelete = true
  await expect(backend.remove(namespace, "stable-id")).rejects.toThrow("not confirmed")
  partialDelete = false
  await backend.remove(namespace, "stable-id")
  expect(await backend.state(namespace, "stable-id")).toBe("missing")
})
test("queued namespace erasure is not treated as confirmed deletion", async () => {
  namespaceDeleteStatus = "queued"
  await expect(backend.clear(namespace)).rejects.toThrow("not confirmed")
  namespaceDeleteStatus = "deleted"
  await backend.clear(namespace)
})
