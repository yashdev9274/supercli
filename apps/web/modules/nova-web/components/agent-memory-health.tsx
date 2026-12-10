"use client"

import { useEffect, useState } from "react"

import type { AgentMemoryHealth } from "../../nova/agent-memory/health"
import { getAgentMemoryHealth } from "../api"

export function MemoryHealthStatus({ health }: { health: AgentMemoryHealth }) {
  return <div role="status" className="space-y-1 text-xs leading-5 text-neutral-400">
    <p>Memory is stored with the hosted memory service.</p>
    {!health.configured ? <p className="text-amber-300">Memory storage is not configured. New memories cannot be saved until the service is configured.</p> : null}
    <p>{health.indexed} saved · {health.queued} awaiting indexing · {health.failed} failed</p>
    {health.failed > 0 ? <p className="text-amber-300">Some memories were not saved. Their source conversations are still available; resend the facts you want remembered after the service is restored.</p> : null}
    {health.queued > 0 ? <p>Pending records are not confirmed saved. Refresh to check their status.</p> : null}
  </div>
}

export function AgentMemoryHealthCard({ agentId }: { agentId: string }) {
  const [health, setHealth] = useState<AgentMemoryHealth | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setHealth(null)
    setError(null)
    void getAgentMemoryHealth(agentId, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setHealth(result.health) })
      .catch(() => { if (!controller.signal.aborted) setError("Could not check memory status. Try again.") })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [agentId, revision])
  return <section aria-label="Memory storage status" className="mt-5 rounded-lg border border-white/[0.08] bg-[#151517] p-4">
    {loading ? <p role="status" className="text-xs text-neutral-400">Checking memory status…</p> : health ? <MemoryHealthStatus health={health} /> : null}
    {error ? <p role="alert" className="text-xs text-amber-300">{error}</p> : null}
    <button type="button" disabled={loading} onClick={() => setRevision((current) => current + 1)} className="mt-2 rounded px-2 py-1 text-xs text-neutral-300 hover:bg-white/[0.07] disabled:opacity-40">Refresh status</button>
  </section>
}
