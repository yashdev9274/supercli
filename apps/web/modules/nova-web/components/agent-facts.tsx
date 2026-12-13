"use client"

import { useEffect, useState } from "react"
import { requestJson } from "../api"

type Fact = { id: string; content: string; essential: boolean; source: string; sourceSessionId: string | null; revision: number }
const field = "w-full rounded-lg border border-white/10 bg-[#151517] p-2 text-xs text-neutral-200"
const button = "rounded border border-white/10 px-3 py-1.5 text-xs text-neutral-300 disabled:opacity-40"
export function AgentFacts({ agentId }: { agentId: string }) {
  const url = `/api/nova/agents/${encodeURIComponent(agentId)}/facts`
  const [facts, setFacts] = useState<Fact[]>([])
  const [content, setContent] = useState("")
  const [essential, setEssential] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reload = async () => { const data = await requestJson<{ facts: Fact[] }>(url, { cache: "no-store" }); setFacts(data.facts) }
  useEffect(() => {
    const controller = new AbortController()
    void requestJson<{ facts: Fact[] }>(url, { cache: "no-store", signal: controller.signal }).then((data) => setFacts(data.facts)).catch((error) => { if (!controller.signal.aborted) setError(error.message) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [url])
  const mutate = async (method: string, body?: unknown, id?: string) => {
    setBusy(true); setError(null)
    try {
      await requestJson(id ? `${url}/${encodeURIComponent(id)}` : url, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      await reload()
      if (method === "POST") { setContent(""); setEssential(false) }
    } catch (error) { setError(error instanceof Error ? error.message : "Memory could not be saved") }
    finally { setBusy(false) }
  }
  return <section className="mt-6 space-y-3"><h2 className="text-sm text-neutral-200">Saved facts and preferences</h2><p className="text-xs leading-5 text-neutral-500">Stored in your Nova account database, separate from hosted task history. Up to 200 facts; up to eight essential facts are included in future turns. Saving here needs no Supermemory connection. Device-local memory is unavailable.</p>{error ? <p role="alert" className="text-xs text-red-300">{error}</p> : null}<textarea aria-label="New saved fact" maxLength={2000} className={field} value={content} onChange={(event) => setContent(event.target.value)} /><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-xs text-neutral-400"><input type="checkbox" checked={essential} onChange={(event) => setEssential(event.target.checked)} />Essential</label><button className={button} type="button" disabled={busy || loading || !content.trim()} onClick={() => void mutate("POST", { content, essential })}>Save fact</button><button type="button" className={button} disabled={busy || loading} onClick={() => { setBusy(true); setError(null); void reload().catch((error) => setError(error.message)).finally(() => setBusy(false)) }}>Refresh</button><a className="text-xs text-neutral-400 underline" href={`${url}?export=1`} download="agent-memory.json">Export facts</a></div>{loading ? <p className="text-xs text-neutral-500">Loading saved facts…</p> : facts.length ? facts.map((fact) => <FactEditor key={`${fact.id}:${fact.revision}`} fact={fact} agentId={agentId} busy={busy} onSave={(patch) => mutate("PATCH", { ...patch, revision: fact.revision }, fact.id)} onDelete={() => mutate("DELETE", undefined, fact.id)} />) : <p className="text-xs text-neutral-500">No saved facts yet.</p>}</section>
}
function FactEditor({ fact, agentId, busy, onSave, onDelete }: { fact: Fact; agentId: string; busy: boolean; onSave: (patch: { content: string; essential: boolean }) => Promise<void>; onDelete: () => Promise<void> }) {
  const [content, setContent] = useState(fact.content)
  const [essential, setEssential] = useState(fact.essential)
  return <div className="space-y-2 rounded-lg border border-white/10 p-3"><textarea aria-label="Saved fact" maxLength={2000} className={field} value={content} onChange={(event) => setContent(event.target.value)} /><div className="flex flex-wrap items-center gap-3 text-xs text-neutral-400"><label className="flex items-center gap-2"><input type="checkbox" checked={essential} onChange={(event) => setEssential(event.target.checked)} />Essential</label><span>Source: {fact.source} · revision {fact.revision}</span>{fact.sourceSessionId ? <a className="underline" href={`/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(fact.sourceSessionId)}`}>Source chat</a> : null}<button className={button} disabled={busy || !content.trim() || (content === fact.content && essential === fact.essential)} onClick={() => void onSave({ content, essential })}>Save changes</button><button className={button} disabled={busy} onClick={() => void onDelete()}>Forget</button></div></div>
}
