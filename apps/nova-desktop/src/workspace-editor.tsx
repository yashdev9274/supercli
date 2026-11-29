import { useEffect, useState } from "react"
import type { WorkspacePatchChange, WorkspacePatchPreview } from "@super/nova/workspace-patch"
import { parseWorkspacePatchProposal } from "@super/nova/workspace-patch"

import { graphqlRequest } from "./graphql"

export function WorkspaceEditor({ sessionId, paths, onApplied, incomingProposal }: { sessionId: string; paths: string[]; onApplied: () => void; incomingProposal: { id: number; text: string } | null }) {
  const [path, setPath] = useState("")
  const [content, setContent] = useState("")
  const [action, setAction] = useState<WorkspacePatchChange["action"]>("update")
  const [changes, setChanges] = useState<WorkspacePatchChange[]>([])
  const [proposal, setProposal] = useState("")
  const [loaded, setLoaded] = useState(false)
  const [preview, setPreview] = useState<WorkspacePatchPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  useEffect(() => {
    if (incomingProposal) {
      setProposal(incomingProposal.text)
      setNotice("Proposal received. Load it for review; your current selection is kept until then.")
    }
  }, [incomingProposal])
  async function perform(operation: "load" | "preview" | "apply") {
    if (busy) return
    setBusy(true)
    setNotice("")
    try {
      if (operation === "load") {
        const { workspaceFile } = await graphqlRequest<{ workspaceFile: { content: string } }>(
          "query($sessionId: ID!, $path: String!) { workspaceFile(sessionId: $sessionId, path: $path) { content } }", { sessionId, path },
        )
        setContent(workspaceFile.content)
        setLoaded(true)
        setPreview(null)
      } else if (operation === "preview") {
        const result = await graphqlRequest<{ previewPatch: WorkspacePatchPreview }>(
          "mutation($input: PatchInput!) { previewPatch(input: $input) { id expiresAt diff files { action path before after } } }", { input: { sessionId, changes } },
        )
        setPreview(result.previewPatch)
      } else if (preview) {
        await graphqlRequest("mutation($sessionId: ID!, $previewId: ID!) { applyPatch(sessionId: $sessionId, previewId: $previewId) }", { sessionId, previewId: preview.id })
        setPreview(null)
        setChanges([])
        setLoaded(false)
        setNotice("Reviewed changes applied. Your staging is preserved.")
        onApplied()
      }
    } catch (error) {
      setPreview(null)
      onApplied()
      setNotice(error instanceof Error ? error.message : "The file operation could not be confirmed. Reload the file before retrying.")
    } finally { setBusy(false) }
  }
  return <details className="workspace-editor" open={incomingProposal ? true : undefined}><summary>Browse & edit files</summary>
    <details open={incomingProposal ? true : undefined}><summary>Import agent proposal</summary>
      <p>Paste a JSON object with a changes array. Each change has an action (create, update, or delete) and a relative path. Create and update also need complete file content.</p>
      <label>Proposal<textarea className="source-editor" spellCheck={false} disabled={busy} value={proposal} onChange={(event) => setProposal(event.target.value)} placeholder={'{"changes":[{"action":"create","path":"example.txt","content":"Hello\\n"}]}'} /></label>
      <button className="secondary-action" disabled={busy || !proposal.trim()} onClick={() => {
        try {
          const parsed = parseWorkspacePatchProposal(proposal)
          setChanges(parsed)
          setPreview(null)
          setNotice("Proposal loaded. Review the selected changes before applying.")
        } catch (error) { setNotice(error instanceof Error ? error.message : "Invalid proposal") }
      }}>Load proposal for review</button>
    </details>
    <label>Operation<select disabled={busy} value={action} onChange={(event) => { setAction(event.target.value as WorkspacePatchChange["action"]); setPath(""); setContent(""); setLoaded(false) }}>
      <option value="update">Edit file</option><option value="create">Create file</option><option value="delete">Delete file</option>
    </select></label>
    {action === "create" ? <label>New relative path<input disabled={busy} value={path} placeholder="src/new-file.ts" onChange={(event) => setPath(event.target.value)} /></label> : <label>File<select disabled={busy} value={path} onChange={(event) => { setPath(event.target.value); setLoaded(false); setPreview(null) }}>
      <option value="">Choose a readable file</option>{paths.map((path) => <option key={path} value={path}>{path}</option>)}
    </select></label>}
    <button className="secondary-action" disabled={!path || busy || action === "create"} onClick={() => void perform("load")}>Load file</button>
    {(loaded || action === "create") && <>
      {action === "delete" ? <><p>This file will be deleted after review.</p><pre>{content || "(empty file)"}</pre></> : <label>Contents<textarea className="source-editor" spellCheck={false} disabled={busy} value={content} onChange={(event) => { setContent(event.target.value); setPreview(null) }} /></label>}
      <button className="secondary-action" disabled={!path || busy || (changes.length >= 8 && !changes.some((item) => item.path === path))} onClick={() => {
        const change: WorkspacePatchChange = action === "delete" ? { action, path } : { action, path, content }
        setChanges((current) => [...current.filter((item) => item.path !== path), change])
        setPreview(null); setPath(""); setContent(""); setLoaded(false)
      }}>Add to review</button>
    </>}
    {changes.length > 0 && <div className="local-preview">
      <h4>Selected changes ({changes.length}/8)</h4>
      <ul>{changes.map((item) => <li key={item.path}>{item.action} · {item.path} <button disabled={busy} aria-label={`Remove ${item.path} from review`} onClick={() => { setChanges((current) => current.filter((entry) => entry.path !== item.path)); setPreview(null) }}>Remove</button></li>)}</ul>
      <p>Up to 24,000 UTF-8 bytes of replacement text per review.</p>
      <button className="secondary-action" disabled={busy} onClick={() => void perform("preview")}>Review selected changes</button>
    </div>}
    {preview && <div className="local-preview">
      <h4>Review {preview.files.length} file changes</h4><pre>{preview.diff}</pre>
      <p>Applies only while every file and Git state match this review. Expires {new Date(preview.expiresAt).toLocaleTimeString()}.</p>
      <button className="secondary-action" disabled={busy} onClick={() => void perform("apply")}>Apply reviewed changes</button>
      <button className="secondary-action" disabled={busy} onClick={() => setPreview(null)}>Discard preview</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
  </details>
}
