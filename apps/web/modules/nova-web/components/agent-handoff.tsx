"use client"

import { useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { createSession, listAgents } from "../api"
import { clearCreationAttempt, creationAttempt } from "../creation-attempt"
import { agentCapabilities } from "../../nova/agents/capabilities"
import { agentRuntimeIssue } from "../../nova/agents/runtime-contract"
import type { AgentSessionSummary, NovaAgent } from "../types"

/** Opens an independent conversation; it does not enqueue or execute work. */
export function AgentHandoff({ sourceSessionId, userId, onCreated }: { sourceSessionId: string; userId: string; onCreated: (session: AgentSessionSummary) => void }) {
  const [open, setOpen] = useState(false)
  const [agents, setAgents] = useState<NovaAgent[]>([])
  const [agentId, setAgentId] = useState("")
  const [context, setContext] = useState("")
  const [reviewed, setReviewed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitting = useRef(false)
  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true); setError(null)
    void listAgents().then(({ agents }) => { if (active) setAgents(agents) }).catch(() => { if (active) setError("Could not load your bot agents. Close and retry.") }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [open])
  const agent = agents.find((item) => item.id === agentId)
  let issue: string | null = null
  try { if (agent) issue = agentRuntimeIssue(agent, agent.provider || "supercode") }
  catch { issue = "Repair this bot’s permissions or host settings before continuing." }
  let permissions = null
  try { if (agent) permissions = agentCapabilities(agent.capabilities) } catch { /* Invalid policy is explained above. */ }
  const submit = async () => {
    if (!agent || !context.trim() || !reviewed || issue || submitting.current) return
    submitting.current = true; setBusy(true); setError(null)
    const scope = `agent-handoff:${sourceSessionId}`
    const payload = { agentId, objective: context.trim(), handoff: { sourceSessionId, reviewed: true as const } }
    try {
      const { session } = await createSession(payload.objective, { agentId, handoff: payload.handoff, mode: "agent", clientRequestId: creationAttempt(userId, scope, payload) })
      clearCreationAttempt(userId, scope)
      setOpen(false); setContext(""); setReviewed(false)
      onCreated(session)
    } catch (error) { setError(error instanceof Error ? error.message : "Could not open the bot conversation") }
    finally { submitting.current = false; setBusy(false) }
  }
  const field = "w-full rounded-lg border border-white/10 bg-[#151517] p-2 text-xs text-neutral-200"
  return <><button type="button" className="px-2 text-xs text-neutral-400 hover:text-white" onClick={() => { setReviewed(false); setOpen(true) }}>Continue with bot agent</button><Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value) }}><DialogContent className="border-white/10 bg-[#151517] text-neutral-200"><DialogTitle>Continue with a bot agent</DialogTitle><DialogDescription>Choose an agent and review the context you want to share. The new conversation uses that agent’s permissions. No work starts until you send a request there.</DialogDescription><label className="text-xs">Bot agent<select aria-label="Target bot agent" disabled={loading || busy} className={field} value={agentId} onChange={(event) => { setAgentId(event.target.value); setReviewed(false) }}><option value="">{loading ? "Loading agents…" : "Choose an agent"}</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>{agent ? <p className="text-xs leading-5 text-neutral-400">Agent: {agent.name}. Workspace: {agent.capabilities?.workspace ?? "write"}; integrations: {agent.capabilities?.integrations ?? "write"}; memory: {agent.capabilities?.memory ?? "write"}. Host: {agent.executionHost?.kind ?? "cloud"}. Full thread history, files and tool access are not copied.</p> : null}{permissions ? <details className="text-xs text-neutral-400"><summary>Review all agent permissions</summary><pre className="max-h-48 overflow-auto whitespace-pre-wrap">{JSON.stringify(permissions, null, 2)}</pre></details> : null}<label className="text-xs">Context to share<textarea aria-label="Handoff context" maxLength={20_000} className={field} value={context} onChange={(event) => { setContext(event.target.value); setReviewed(false) }} /></label><label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />I reviewed the target agent and the context being shared.</label>{issue || error ? <p role="alert" className="text-xs text-amber-300">{issue || error}</p> : null}<button type="button" disabled={busy || loading || !agent || !context.trim() || !reviewed || Boolean(issue)} className="rounded-lg bg-white px-3 py-2 text-xs text-black disabled:opacity-40" onClick={() => void submit()}>{busy ? "Opening…" : "Open bot conversation"}</button></DialogContent></Dialog></>
}
