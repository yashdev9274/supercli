import type { DesktopWorkspace } from "@super/nova/desktop"
import type { WorkspacePatchRecovery } from "@super/nova/workspace-patch"
import { useState } from "react"

import { WorkspaceEditor } from "./workspace-editor"
import { WorkspacePublish } from "./workspace-publish"
import { LocalTaskPanel } from "./local-task-panel"
import { graphqlRequest } from "./graphql"

export type WorkspaceDetails = DesktopWorkspace & { paths: string[]; diff: string; diffTruncated: boolean; files: Array<{ path: string; status: string }>; pendingPatch: WorkspacePatchRecovery | null }

export function WorkspacePanel({ workspace, loading, error, onRefresh, onClose, incomingProposal }: { workspace: WorkspaceDetails | null; loading: boolean; error: string; onRefresh: () => void; onClose: () => void; incomingProposal: { sessionId: string; id: number; text: string } | null }) {
  const [revoking, setRevoking] = useState(false)
  const [notice, setNotice] = useState("")
  async function revoke() {
    if (!workspace || revoking) return
    setRevoking(true)
    try {
      await graphqlRequest("mutation($projectId: ID!) { revokeProject(projectId: $projectId) }", { projectId: workspace.projectId })
      window.dispatchEvent(new Event("nova-project-grants-changed"))
      onRefresh()
    } catch { setNotice("Could not confirm revocation. Reconnect before continuing.") }
    finally { setRevoking(false) }
  }
  return <aside className="workspace-panel" aria-label="Workspace tools">
    <div className="panel-header"><span>Workspace</span><button className="icon-button" aria-label="Close workspace panel" onClick={onClose}>×</button></div>
    <div className="workspace-details">
      <button className="secondary-action" onClick={onRefresh} disabled={loading}>{loading ? "Loading…" : "Refresh workspace"}</button>
      {error ? <p role="alert">{error}</p> : workspace ? <>
        <p className="workspace-path">{workspace.path}</p><p>{workspace.branch ?? "Detached HEAD"} · {workspace.mode === "worktree" ? "Isolated worktree" : "Current checkout"}</p>
        {workspace.pendingPatch ? <div className="local-preview" role="alert">
          <h4>Review interrupted changes</h4><p>Application could not be confirmed. Inspect these files and the current diff before continuing. Nothing will be reapplied.</p>
          <ul>{workspace.pendingPatch.paths.map((path) => <li key={path}>{path}</li>)}</ul>
          <button className="secondary-action" disabled={revoking} onClick={() => {
            setRevoking(true)
            void graphqlRequest("mutation($sessionId: ID!, $previewId: ID!) { acknowledgePatch(sessionId: $sessionId, previewId: $previewId) }", { sessionId: workspace.threadId, previewId: workspace.pendingPatch?.id })
              .then(onRefresh).catch(() => setNotice("Could not clear recovery. Refresh before continuing.")).finally(() => setRevoking(false))
          }}>Keep current files and clear recovery</button>
        </div> : <WorkspaceEditor key={`edit:${workspace.threadId}`} sessionId={workspace.threadId} paths={workspace.paths} onApplied={onRefresh} incomingProposal={incomingProposal?.sessionId === workspace.threadId ? incomingProposal : null} />}
        <LocalTaskPanel key={`local:${workspace.threadId}`} sessionId={workspace.threadId} />
        <WorkspacePublish key={`publish:${workspace.threadId}`} sessionId={workspace.threadId} files={workspace.files} onPublished={onRefresh} />
        <h3>Changes ({workspace.files.length})</h3>
        {workspace.files.length ? <ul>{workspace.files.map((file) => <li key={file.path}><code>{file.status}</code> {file.path}</li>)}</ul> : <p>No changes.</p>}
        {workspace.diff && <details><summary>View diff</summary>{workspace.diffTruncated && <p role="status">Showing the first 100,000 characters. Review the complete diff in your Git client.</p>}<pre>{workspace.diff}</pre></details>}
        <details><summary>Readable files ({workspace.paths.length})</summary><ul>{workspace.paths.map((path) => <li key={path}>{path}</li>)}</ul></details>
        <p>Nova shares up to eight small text files per turn. Review local changes before applying them.</p>
        <button className="secondary-action" disabled={revoking} onClick={() => void revoke()}>Revoke project access</button>
        <p>Revocation stops local agents and observation of cloud turns. Hosted runs may continue.</p>
      </> : !loading && <p>Choose a project before starting a new thread to share its current checkout.</p>}
    </div>
    {notice && <p role="alert">{notice}</p>}
  </aside>
}
