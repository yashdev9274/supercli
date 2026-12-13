"use client"

import { useEffect, useState } from "react"
import { requestJson } from "../api"

type Job = { id: string; status: string; attempt: number; lastError: string | null; sessionId: string | null; content: string | null; deletedAt: string | null }
type Suggestion = { id: string; content: string; sourceSessionId: string }
const button = "rounded border border-white/10 px-3 py-1.5 text-xs text-neutral-300 disabled:opacity-40"

export function AgentMemoryJobs({ agentId, onFactsChanged }: { agentId: string; onFactsChanged?: () => void }) {
  const base = `/api/nova/agents/${encodeURIComponent(agentId)}/memory`
  const [jobs, setJobs] = useState<Job[]>([])
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      requestJson<{ jobs: Job[] }>(`${base}/jobs`, { cache: "no-store", signal: controller.signal }),
      requestJson<{ suggestions: Suggestion[] }>(`${base}/suggestions`, { cache: "no-store", signal: controller.signal }),
    ]).then(([data, review]) => { if (!controller.signal.aborted) { setJobs(data.jobs); setSuggestions(review.suggestions); setError("") } }).catch(() => { if (!controller.signal.aborted) setError("Could not load indexing jobs and memory suggestions") })
    return () => controller.abort()
  }, [base, revision])
  async function mutate(path: string, body: unknown, method = "POST") {
    if (busy) return
    setBusy(true); setError("")
    try { await requestJson(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); setRevision((value) => value + 1); if (path.endsWith("/suggestions")) onFactsChanged?.() }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Memory operation failed") }
    finally { setBusy(false) }
  }
  return <section className="mt-6 space-y-3" aria-label="Memory jobs and review">
    <div className="flex flex-wrap items-center gap-3"><h2 className="text-sm text-neutral-300">Indexing and review</h2><button type="button" className={button} disabled={busy} onClick={() => setRevision((value) => value + 1)}>Refresh jobs</button><a href={`${base}/jobs?export=1`} download="agent-history-jobs.json" className="text-xs text-neutral-400 underline">Export recent jobs</a></div>
    <p className="text-xs leading-5 text-neutral-500">Suggestions become ordinary saved facts only after your review. They are never automatically essential. Indexing retries use the original saved task content.</p>
    {error ? <p role="alert" className="text-xs text-amber-300">{error}</p> : null}
    {suggestions.map((suggestion) => <div key={suggestion.id} className="space-y-2 rounded-lg border border-white/10 p-3 text-xs text-neutral-300"><p className="whitespace-pre-wrap">{suggestion.content}</p><div className="flex flex-wrap gap-3"><a className="text-neutral-400 underline" href={`/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(suggestion.sourceSessionId)}`}>Source conversation</a><button type="button" disabled={busy} className={button} onClick={() => void mutate(`${base}/suggestions`, { id: suggestion.id, decision: "accept" })}>Accept as saved fact</button><button type="button" disabled={busy} className={button} onClick={() => void mutate(`${base}/suggestions`, { id: suggestion.id, decision: "dismiss" })}>Dismiss suggestion</button></div></div>)}
    {jobs.length ? jobs.map((job) => <div key={job.id} className="space-y-2 rounded-lg border border-white/10 p-3 text-xs text-neutral-400"><p>{job.deletedAt ? "Forgotten locally · " : ""}{job.status} · {job.attempt} attempts</p>{job.lastError ? <p>{job.lastError}</p> : null}{job.content ? <p className="whitespace-pre-wrap">{job.content.slice(0, 300)}</p> : null}<div className="flex flex-wrap gap-3">{job.sessionId ? <a className="underline" href={`/agents/${encodeURIComponent(agentId)}/chats/${encodeURIComponent(job.sessionId)}`}>Source conversation</a> : null}{job.status === "failed" && (job.content || job.deletedAt) ? <button type="button" disabled={busy} className={button} onClick={() => void mutate(`${base}/jobs`, { jobId: job.id })}>{job.deletedAt ? "Retry remote deletion" : "Retry indexing job"}</button> : null}{!job.deletedAt ? <button type="button" disabled={busy} className={button} onClick={() => void mutate(`${base}/${encodeURIComponent(job.id)}`, {}, "DELETE")}>Forget history item</button> : null}</div></div>) : <p className="text-xs text-neutral-500">No history indexing jobs.</p>}
  </section>
}
