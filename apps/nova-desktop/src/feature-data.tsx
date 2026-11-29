import { useEffect, useState } from "react"
import type { DesktopFeature, DesktopFeatureResult } from "@super/nova/desktop-features"

import { graphqlRequest } from "./graphql"

const TITLES: Record<DesktopFeature, string> = { agents: "Agents", automations: "Automations", pulls: "Pull requests", connections: "Connections", activity: "Activity", usage: "Usage", billing: "Billing" }
type Review = { id: string; prNumber: number; prTitle: string; status: string; review: string; body: string | null; prState: string; baseRef: string; headRef: string; additions: number; deletions: number; changedFiles: number }

export function FeatureData({ feature }: { feature: DesktopFeature }) {
  const [result, setResult] = useState<DesktopFeatureResult | null>(null)
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState("")
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const [name, setName] = useState("")
  const [instructions, setInstructions] = useState("")
  const [description, setDescription] = useState("")
  const [editing, setEditing] = useState<string | null>(null)
  const [editVersion, setEditVersion] = useState<number | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [day, setDay] = useState(1)
  const [time, setTime] = useState("09:00")
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [pendingChange, setPendingChange] = useState<{ id: string; title: string; status: string } | null>(null)
  useEffect(() => {
    let active = true
    setResult(null)
    void graphqlRequest<{ feature: DesktopFeatureResult }>(
      "query($name: String!) { feature(name: $name) { state message items { id title description instructions status detail canManage } } }", { name: feature },
    ).then(({ feature }) => { if (active) setResult(feature) })
      .catch(() => { if (active) setResult({ state: "unavailable", items: [] }) })
    return () => { active = false }
  }, [feature, revision])
  async function create() {
    if (busy) return
    setBusy(true)
    setNotice("")
    try {
      if (feature === "agents") {
        await graphqlRequest("mutation($input: DesktopAgentInput!) { createAgent(input: $input) }", { input: { name, instructions, description: "", provider: "supercode", model: "deepseek-v4-flash" } })
      } else {
        const [hour, minute] = time.split(":").map(Number)
        await graphqlRequest("mutation($input: WeeklyAutomationInput!) { createWeeklyAutomation(input: $input) }", { input: { name, instructions, day, hour, minute, timezone } })
      }
      setName("")
      setInstructions("")
      setCreating(false)
      setNotice(feature === "agents" ? "Agent created." : "Weekly automation created paused. Review it, then choose Enable when ready.")
    } catch (error) { setNotice(error instanceof Error ? error.message : "Creation could not be confirmed. Refresh before retrying.") }
    finally { setBusy(false); setRevision((value) => value + 1) }
  }
  async function saveAgent() {
    if (!editing || busy) return
    setBusy(true)
    setNotice("")
    try {
      if (feature === "automations") {
        if (editVersion === null) throw new Error("Reload this automation before saving")
        await graphqlRequest("mutation($input: DesktopAutomationEditInput!) { editAutomation(input: $input) }", { input: { id: editing, name, instructions, version: editVersion } })
      } else {
        await graphqlRequest("mutation($input: DesktopAgentEditInput!) { editAgent(input: $input) }", { input: { id: editing, name, description, instructions } })
      }
      setEditing(null)
      setName("")
      setDescription("")
      setInstructions("")
      setNotice(feature === "agents" ? "Agent updated." : "Automation updated.")
    } catch (error) { setNotice(error instanceof Error ? error.message : "Update could not be confirmed. Refresh before retrying.") }
    finally { setBusy(false); setRevision((value) => value + 1) }
  }
  async function openAgent(id: string) {
    if (busy) return
    setBusy(true)
    setNotice("")
    try {
      const { agentForEdit: agent } = await graphqlRequest<{ agentForEdit: { id: string; title: string; description: string; instructions: string } }>("query($id: ID!) { agentForEdit(id: $id) { id title description instructions } }", { id })
      setCreating(false)
      setEditing(agent.id)
      setName(agent.title)
      setDescription(agent.description)
      setInstructions(agent.instructions)
    } catch { setNotice("Could not load this agent for editing. Refresh and try again.") }
    finally { setBusy(false) }
  }
  async function openAutomation(id: string) {
    if (busy) return
    setBusy(true)
    setNotice("")
    try {
      const { automationForEdit: item } = await graphqlRequest<{ automationForEdit: { id: string; title: string; instructions: string; version: number } }>("query($id: ID!) { automationForEdit(id: $id) { id title instructions version } }", { id })
      setCreating(false)
      setEditing(item.id)
      setEditVersion(item.version)
      setName(item.title)
      setInstructions(item.instructions)
    } catch { setNotice("Could not load this automation for editing. Refresh and try again.") }
    finally { setBusy(false) }
  }
  async function openReview(id: string) {
    if (busy) return
    setBusy(true)
    setNotice("")
    try {
      const result = await graphqlRequest<{ review: Review }>("query($id: ID!) { review(id: $id) { id prNumber prTitle status review body prState baseRef headRef additions deletions changedFiles } }", { id })
      setReview(result.review)
    } catch { setNotice("Could not load this pull request. Check your GitHub connection and try again.") }
    finally { setBusy(false) }
  }
  async function change() {
    if (!pendingChange || busy) return
    setBusy(true)
    setNotice("")
    try {
      await graphqlRequest("mutation($name: String!, $input: FeatureChangeInput!) { changeFeature(name: $name, input: $input) }", { name: feature, input: { id: pendingChange.id, status: pendingChange.status } })
      setNotice("Change saved.")
    } catch (error) { setNotice(error instanceof Error ? error.message : "Change could not be confirmed. Refresh before retrying.") }
    finally { setPendingChange(null); setBusy(false); setRevision((value) => value + 1) }
  }
  const items = result?.items.filter((item) => `${item.title} ${item.description}`.toLowerCase().includes(query.toLowerCase())) ?? []
  if (feature === "pulls" && review) return <div className="feature-scroll"><div className="feature-wrap">
    <button className="secondary-action" onClick={() => setReview(null)}>← Pull requests</button>
    <div className="page-overline">PULL REQUEST #{review.prNumber}</div>
    <h1>{review.prTitle}</h1>
    <p>{review.prState} · {review.headRef} → {review.baseRef} · {review.changedFiles} files · +{review.additions} −{review.deletions}</p>
    {review.body && <section><h2>Description</h2><div className="message-content">{review.body}</div></section>}
    <section><h2>Review <span className="small-pill">{review.status}</span></h2><div className="message-content">{review.review || "No review available yet."}</div></section>
  </div></div>
  return <div className="feature-scroll"><div className="feature-wrap">
    <div className="feature-heading"><div><div className="page-overline">YOUR WORKSPACE</div><h1>{TITLES[feature]}</h1></div><div className="feature-actions">
      {(feature === "agents" || feature === "automations") && <button className="secondary-action" disabled={busy} onClick={() => { setEditing(null); setName(""); setDescription(""); setInstructions(""); setCreating((value) => !value) }}>{creating ? "Close form" : feature === "agents" ? "New agent" : "New weekly automation"}</button>}
      <button className="secondary-action" disabled={busy || !result} onClick={() => setRevision((value) => value + 1)}>Refresh</button>
    </div></div>
    {creating && <form className="feature-form" onSubmit={(event) => { event.preventDefault(); void create() }}>
      <label>Name<input required maxLength={120} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
      <label>Instructions<textarea required maxLength={20_000} value={instructions} disabled={busy} onChange={(event) => setInstructions(event.target.value)} /></label>
      {feature === "automations" && <>
        <label>Day<select value={day} onChange={(event) => setDay(Number(event.target.value))}>{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>
        <label>Local time<input type="time" required value={time} onChange={(event) => setTime(event.target.value)} /></label>
        <label>Timezone<input required value={timezone} onChange={(event) => setTimezone(event.target.value)} placeholder="Asia/Kolkata" /></label>
        <p>Created paused, running as your own account, with a limit of one run per day. Enable it after review.</p>
      </>}
      <p>Uses DeepSeek V4 Flash through your Nova account. Instructions and tools remain governed by the hosted agent service.</p>
      <button className="secondary-action" disabled={busy || !name.trim() || !instructions.trim()}>{busy ? "Creating…" : feature === "agents" ? "Create agent" : "Create paused automation"}</button>
    </form>}
    {editing && <form className="feature-form" onSubmit={(event) => { event.preventDefault(); void saveAgent() }}>
      <h2>Edit {feature === "agents" ? "agent" : "automation"}</h2>
      <label>Name<input required maxLength={feature === "agents" ? 120 : 160} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
      {feature === "agents" && <label>Description<input maxLength={500} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} /></label>}
      <label>Instructions<textarea required maxLength={20_000} value={instructions} disabled={busy} onChange={(event) => setInstructions(event.target.value)} /></label>
      <button className="secondary-action" disabled={busy || !name.trim() || !instructions.trim()}>{busy ? "Saving…" : "Save changes"}</button>
      <button type="button" className="secondary-action" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {pendingChange && <div className="feature-form" role="group" aria-label="Confirm change"><p>{pendingChange.status === "archived" ? "Archive" : pendingChange.status === "active" ? "Enable scheduled runs for" : "Pause"} {pendingChange.title}?</p><button className="secondary-action" disabled={busy} onClick={() => void change()}>Confirm</button><button className="secondary-action" disabled={busy} onClick={() => setPendingChange(null)}>Cancel</button></div>}
    <div className="feature-search"><input aria-label={`Search ${TITLES[feature]}`} placeholder="Filter results…" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    {!result ? <p role="status">Loading {TITLES[feature].toLowerCase()}…</p> : result.state !== "ready" ? <p role="alert">{result.state === "sign-in-required" ? "Sign in from Threads to load this page." : result.message ?? "Could not load this page. Check your connection and retry."}</p> : items.length === 0 ? <div className="feature-empty"><h2>{query ? "No matching results" : "Nothing here yet"}</h2><p>{query ? "Try a different search." : `Your ${TITLES[feature].toLowerCase()} will appear here.`}</p></div> : <div className="feature-records">{items.map((item) => <article className="feature-record" key={item.id}>
      <div><h2>{item.title}</h2><span className="small-pill">{item.status}</span></div>
      {item.description && <p>{item.description}</p>}{item.detail && <small>{item.detail}</small>}
      {feature === "pulls" && <button className="secondary-action" disabled={busy} onClick={() => void openReview(item.id)}>View pull request</button>}
      {feature === "agents" && item.canManage && <button className="secondary-action" disabled={busy} onClick={() => void openAgent(item.id)}>Edit</button>}
      {feature === "automations" && item.canManage && <button className="secondary-action" disabled={busy} onClick={() => void openAutomation(item.id)}>Edit</button>}
      {item.canManage && (feature === "agents" || feature === "automations") && <button className="secondary-action" disabled={busy} onClick={() => setPendingChange({ id: item.id, title: item.title, status: feature === "agents" ? "archived" : item.status === "active" ? "paused" : "active" })}>{feature === "agents" ? "Archive" : item.status === "active" ? "Pause" : "Enable"}</button>}
    </article>)}</div>}
  </div></div>
}
