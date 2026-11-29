import { useEffect, useState } from "react"

import { graphqlRequest } from "./graphql"

type Approval = {
  id: string
  sessionId: string
  runId: string
  toolInvocationId: string | null
  capability: string
  normalizedArgsHash: string
  status: string
  expiresAt: string
  preview: string | null
}
type ApprovalList = { state: string; approvals: Approval[] }
const QUERY = `query { approvals { state approvals { id sessionId runId toolInvocationId capability normalizedArgsHash status expiresAt preview } } }`
const DECIDE = `mutation DecideApproval($input: ApprovalDecision!) { decideApproval(input: $input) { state status } }`

export function ApprovalsView() {
  const [result, setResult] = useState<ApprovalList | null>(null)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [now, setNow] = useState(Date.now)
  const hasPending = result?.approvals.some((approval) => approval.status === "pending") ?? false
  useEffect(() => {
    if (!hasPending) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [hasPending])
  useEffect(() => {
    let active = true
    setResult(null)
    void graphqlRequest<{ approvals: ApprovalList }>(QUERY)
      .then(({ approvals }) => { if (active) setResult(approvals) })
      .catch(() => { if (active) setResult({ state: "unavailable", approvals: [] }) })
    return () => { active = false }
  }, [revision])

  async function decide(approval: Approval, decision: "approved" | "denied") {
    if (busy) return
    const expiresAt = Date.parse(approval.expiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      setNotice("This request expired. Review the refreshed list.")
      setRevision((value) => value + 1)
      return
    }
    setBusy(approval.id)
    setNotice("")
    try {
      const { decideApproval } = await graphqlRequest<{ decideApproval: { state: string; status: string | null } }>(DECIDE, {
        input: { approvalId: approval.id, decision, sessionId: approval.sessionId, runId: approval.runId, toolInvocationId: approval.toolInvocationId, capability: approval.capability, normalizedArgsHash: approval.normalizedArgsHash },
      })
      setNotice(decideApproval.state === "ready" ? `Request ${decideApproval.status}.` : decideApproval.state === "stale" ? "This request changed or expired. Review the refreshed list." : decideApproval.state === "sign-in-required" ? "Sign in again before deciding." : "The decision could not be confirmed. Check the refreshed list before trying again.")
    } catch { setNotice("The decision could not be confirmed. Check the refreshed list before trying again.") }
    finally { setBusy(null); setRevision((value) => value + 1) }
  }

  const pending = result?.approvals.filter((approval) => approval.status === "pending") ?? []
  return <div className="feature-scroll"><div className="feature-wrap">
    <div className="feature-heading"><div><div className="page-overline">WORKSPACE</div><h1>Approvals</h1><p className="feature-description">Review actions that need your attention.</p></div><button className="secondary-action" disabled={Boolean(busy)} onClick={() => setRevision((value) => value + 1)}>Refresh</button></div>
    {notice && <p role="status" className="conversation-hint">{notice}</p>}
    {!result ? <p className="conversation-hint">Loading approvals…</p> : result.state !== "ready" ? <p role="alert">{result.state === "sign-in-required" ? "Sign in to see approval requests." : "Approvals are unavailable. Try refreshing."}</p> : pending.length === 0 ? <div className="feature-empty"><h2>No pending approvals</h2><p>Actions awaiting your decision will appear here.</p></div> : <div className="approval-list">{pending.map((approval) => {
      const expiresAt = Date.parse(approval.expiresAt)
      const expired = !Number.isFinite(expiresAt) || expiresAt <= now
      return <article className="approval-card" key={approval.id}>
        <div><strong>{approval.capability}</strong><span className="small-pill">{expired ? "Expired" : "Pending"}</span></div>
        <p>Thread {approval.sessionId.slice(0, 12)} · Expires {new Date(approval.expiresAt).toLocaleString()}</p>
        {approval.preview ? <pre>{approval.preview}</pre> : <p>Preview unavailable. Approval is disabled until the action can be reviewed.</p>}
        <div className="approval-actions"><button className="secondary-action" disabled={Boolean(busy) || expired} onClick={() => void decide(approval, "denied")}>Deny</button><button className="secondary-action" disabled={Boolean(busy) || expired || !approval.preview} onClick={() => void decide(approval, "approved")}>{busy === approval.id ? "Recording…" : "Approve action"}</button></div>
      </article>
    })}</div>}
  </div></div>
}
