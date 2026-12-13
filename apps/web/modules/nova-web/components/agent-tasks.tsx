"use client"

import { useEffect, useRef, useState } from "react"
import type { AgentTask } from "../../nova/agents/tasks"
import { requestJson, streamTurn } from "../api"

type AgentResult = { id: string; sessionId: string; title: string; readAt: string | null }

export function AgentTasks({ agentId, onOpen }: { agentId: string; onOpen: (sessionId: string) => void }) {
  const [tasks, setTasks] = useState<AgentTask[]>([])
  const [backgroundEnabled, setBackgroundEnabled] = useState(false)
  const [results, setResults] = useState<AgentResult[]>([])
  const [error, setError] = useState("")
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const startingRef = useRef(false)
  const [starting, setStarting] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setError("")
    setTasks([])
    setResults([])
    const load = () => requestJson<{ tasks: AgentTask[]; backgroundEnabled?: boolean; results?: AgentResult[] }>(`/api/nova/agents/${encodeURIComponent(agentId)}/tasks`, { cache: "no-store", signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) { setTasks(result.tasks); setResults(result.results ?? []); setBackgroundEnabled(result.backgroundEnabled ?? false) } })
      .catch(() => { if (!controller.signal.aborted) setError("Could not load task status. Refresh to retry.") })
    void load()
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load() }, 10_000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [agentId, revision])
  async function cancel(task: AgentTask) {
    if (cancelling) return
    setCancelling(task.id)
    setError("")
    try {
      const result = await requestJson<{ status: string }>(`/api/nova/agents/${encodeURIComponent(agentId)}/tasks/${encodeURIComponent(task.id)}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: task.source }) })
      setNotice(result.status === "cancelled" ? "Task cancelled before execution continued." : result.status === "uncertain" ? "Open this conversation and review its uncertain effects before releasing it." : "Cancellation requested. The worker must confirm it stopped; uncertain effects require review.")
      setRevision((value) => value + 1)
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not cancel task") }
    finally { setCancelling(null) }
  }
  async function start(task: AgentTask) {
    if (!task.sessionId || startingRef.current) return
    startingRef.current = true
    setStarting(task.id)
    setError("")
    try {
      let finished = false
      for await (const event of streamTurn(task.sessionId, "Continue queued task", { deliveryRunId: task.id })) {
        if (event.type === "error") throw new Error(event.message)
        if (event.type === "finish") {
          if (event.reason === "busy") throw new Error("This agent or workspace is still busy. The delivery remains queued.")
          if (!["stop", "completed", "end_turn", "awaiting_input", "replayed", "queued"].includes(event.reason)) throw new Error("This delivery did not finish. Refresh its task status before continuing.")
          finished = true
        }
      }
      if (!finished) throw new Error("The connection ended without a confirmed result. Refresh task status before retrying.")
      setRevision((value) => value + 1)
      onOpen(task.sessionId)
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Could not start the queued delivery") }
    finally { startingRef.current = false; setStarting(null) }
  }
  async function openResult(result: AgentResult) {
    try {
      await requestJson(`/api/nova/agents/${encodeURIComponent(agentId)}/results`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outputId: result.id }) })
      onOpen(result.sessionId)
    } catch { setError("Could not mark the result as read. Refresh to retry.") }
  }
  return <div className="mt-8"><div className="flex items-center justify-between"><h2 className="text-sm font-medium text-neutral-300">Tasks</h2><button type="button" className="text-xs text-neutral-400 underline" onClick={() => setRevision((value) => value + 1)}>Refresh</button></div>
    <p className="mt-2 text-xs text-neutral-500">{backgroundEnabled ? "Hosted tasks run automatically when capacity is free, even after you close the client. Desktop and native-provider tasks require their conversation. Results appear below." : "One task executes at a time for this agent. Queued chats can be started here when capacity is free; routines are dispatched automatically."} Uncertain outcomes hold new work until reviewed.</p>
    {notice ? <p role="status" className="mt-2 text-xs text-neutral-300">{notice}</p> : null}
    {error ? <p role="alert" className="mt-2 text-xs text-amber-200">{error}</p> : null}
    {results.length ? <div className="mt-4"><h3 className="text-sm text-neutral-300">Results · {results.filter((result) => !result.readAt).length} unread</h3>{results.map((result) => <button key={result.id} type="button" onClick={() => void openResult(result)} className="mt-2 block w-full rounded-lg border border-white/[0.08] p-3 text-left text-xs text-neutral-300">{!result.readAt ? "Unread · " : ""}{result.title}</button>)}</div> : null}
    {tasks.map((task) => <div key={`${task.source}:${task.id}`} className="mt-2 rounded-lg border border-white/[0.08] p-3 text-xs"><p className="text-neutral-300">{task.title} · {task.status}</p>{task.progress ? <p className="mt-1 text-neutral-400">{task.progress}</p> : null}{task.nextAction ? <p className="mt-1 text-neutral-300">{task.nextAction}</p> : null}{task.reason ? <p className="mt-1 text-neutral-500">{task.reason}</p> : null}{task.source === "chat" && task.status === "queued" ? <button type="button" disabled={starting !== null} className="mr-3 mt-2 text-neutral-300 underline disabled:opacity-50" onClick={() => void start(task)}>{starting === task.id ? "Running queued task…" : "Start queued task"}</button> : null}{["queued", "gathering_context", "planning", "executing", "delivering", "running", "awaiting_input"].includes(task.status) ? <button type="button" disabled={cancelling !== null} className="mr-3 mt-2 text-neutral-400 underline disabled:opacity-50" onClick={() => void cancel(task)}>Cancel task</button> : null}{task.sessionId ? <button type="button" className="mt-2 text-neutral-400 underline" onClick={() => onOpen(task.sessionId!)}>Open conversation</button> : null}</div>)}
  </div>
}
