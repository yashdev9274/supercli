import { useState } from "react"
import { invoke } from "@tauri-apps/api/core"

import { graphqlRequest } from "./graphql"

type Model = { id: string; label: string }
export function LocalTaskPanel({ sessionId }: { sessionId: string }) {
  const [models, setModels] = useState<Model[]>([])
  const [model, setModel] = useState("")
  const [content, setContent] = useState("")
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  async function connect() {
    setBusy(true)
    setNotice("")
    try {
      const { localModels } = await graphqlRequest<{ localModels: Model[] }>("query($sessionId: ID!) { localModels(sessionId: $sessionId) { id label } }", { sessionId })
      setModels(localModels)
      setModel(localModels[0]?.id ?? "")
      if (!localModels.length) setNotice("Run codex login in your terminal, then reconnect.")
    } catch { setNotice("Install the Codex CLI and sign in with codex login, then reopen this project and reconnect.") }
    finally { setBusy(false) }
  }
  async function start() {
    if (busy) return
    setBusy(true)
    setNotice("")
    try {
      const startTurn = await invoke<{ state: string; runId: string | null } | null>("start_local_task", { sessionId, content, model })
      if (!startTurn) { setNotice("Task cancelled."); return }
      if (startTurn.state !== "started" || !startTurn.runId) throw new Error(startTurn.state === "busy" ? "This thread already has a task running." : "Could not start the task. Check your Nova sign-in.")
      window.dispatchEvent(new CustomEvent("nova-local-task-started", { detail: { sessionId, runId: startTurn.runId, prompt: content } }))
      setContent("")
      setNotice("Task started. Follow its output in the conversation.")
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not start local task") }
    finally { setBusy(false) }
  }
  return <details><summary>Local Codex task</summary>
    <p>Uses your installed Codex CLI and existing ChatGPT login. Codex's read-only sandbox can read device files beyond this project. Each task requires native confirmation. External integrations are disabled; apply file changes separately.</p>
    <p>To propose changes for review, ask for JSON: <code>{'{"changes":[{"action":"update","path":"relative/path","content":"complete file contents"}]}'}</code>. When the task completes, use Review proposed changes to open it in the workspace editor.</p>
    <button className="secondary-action" disabled={busy} onClick={() => void connect()}>{busy ? "Connecting…" : "Connect local Codex"}</button>
    {models.length > 0 && <>
      <label>Local model<select value={model} disabled={busy} onChange={(event) => setModel(event.target.value)}>{models.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}</select></label>
      <label>Task<textarea className="source-editor" value={content} maxLength={20_000} disabled={busy} onChange={(event) => setContent(event.target.value)} placeholder="Inspect this code, explain a bug, or propose a change…" /></label>
      <button className="secondary-action" disabled={busy || !content.trim() || !model} onClick={() => void start()}>Run read-only task</button>
    </>}
    {notice && <p role="status">{notice}</p>}
  </details>
}
