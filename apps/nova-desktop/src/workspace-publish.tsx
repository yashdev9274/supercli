import { useState } from "react"

import { graphqlRequest } from "./graphql"

type Preview = { id: string; branch: string; action: string; diff: string; expiresAt: string }
export function WorkspacePublish({ sessionId, files, onPublished }: { sessionId: string; files: Array<{ path: string; status: string }>; onPublished: () => void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [action, setAction] = useState("commit")
  const [branch, setBranch] = useState("")
  const [baseBranch, setBaseBranch] = useState("main")
  const [message, setMessage] = useState("")
  const [title, setTitle] = useState("")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  async function review() {
    setBusy(true)
    setNotice("")
    setPreview(null)
    try {
      const result = await graphqlRequest<{ previewPublish: Preview }>(
        "mutation($input: PublishInput!) { previewPublish(input: $input) { id branch action diff expiresAt } }",
        { input: { sessionId, action, branch, baseBranch, remote: "origin", message, files: selected, ...(action === "pr" ? { title } : {}) } },
      )
      setPreview(result.previewPublish)
    } catch (error) { setNotice(error instanceof Error ? error.message : "Could not prepare publication") }
    finally { setBusy(false) }
  }
  async function publish() {
    if (!preview || busy) return
    setBusy(true)
    setNotice("")
    const reviewed = preview
    setPreview(null)
    try {
      const { publish } = await graphqlRequest<{ publish: { commitSha: string; branch: string; prUrl: string | null } }>(
        "mutation($sessionId: ID!, $previewId: ID!) { publish(sessionId: $sessionId, previewId: $previewId) { commitSha branch prUrl } }", { sessionId, previewId: reviewed.id },
      )
      setNotice(`${publish.branch} · ${publish.commitSha.slice(0, 12)}${publish.prUrl ? ` · ${publish.prUrl}` : ""}`)
      setSelected([])
      onPublished()
    } catch (error) { setNotice(`${error instanceof Error ? error.message : "Publication could not be confirmed"}. Inspect Git and the remote before retrying.`) }
    finally { setBusy(false) }
  }
  return <details className="workspace-publish"><summary>Commit, push & pull request</summary>
    <fieldset disabled={busy || Boolean(preview)}>
      <legend>Publish selected changes</legend>
      {files.map((file) => <label className="file-check" key={file.path}><input type="checkbox" checked={selected.includes(file.path)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, file.path] : current.filter((path) => path !== file.path))} />{file.status} {file.path}</label>)}
      <label>Action<select value={action} onChange={(event) => setAction(event.target.value)}><option value="commit">Commit locally</option><option value="push">Commit & push</option><option value="pr">Commit, push & open PR</option></select></label>
      <label>Feature branch<input value={branch} onChange={(event) => setBranch(event.target.value)} placeholder="feature/my-change" /></label>
      <label>Base branch<input value={baseBranch} onChange={(event) => setBaseBranch(event.target.value)} /></label>
      <label>Commit message<input value={message} onChange={(event) => setMessage(event.target.value)} /></label>
      {action === "pr" && <label>PR title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>}
      <p>Uses origin. Existing staging blocks publication. Only the selected files enter the commit.</p>
      <button className="secondary-action" disabled={!branch || busy} onClick={() => void review()}>Review publication</button>
    </fieldset>
    {preview && <div className="local-preview"><h4>{preview.action} → {preview.branch}</h4><pre>{preview.diff || "Publish existing HEAD; no new file changes."}</pre><p>Expires {new Date(preview.expiresAt).toLocaleTimeString()}.</p><button className="secondary-action" disabled={busy} onClick={() => void publish()}>Confirm {preview.action}</button><button className="secondary-action" disabled={busy} onClick={() => setPreview(null)}>Back</button></div>}
    {notice && <p role="status">{notice}</p>}
  </details>
}
