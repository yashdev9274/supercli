import { useEffect, useState } from "react"
import type { DesktopProject } from "@super/nova/desktop"

import { graphqlRequest } from "./graphql"

export type WorkspaceChoice = { mode: "current" | "worktree"; sourceRef?: string; newBranch?: string }
type Branch = { name: string; ref: string; current: boolean }

export function WorkspaceSetup({ project, choice, onChange, onInitialized }: {
  project: DesktopProject
  choice: WorkspaceChoice
  onChange: (choice: WorkspaceChoice) => void
  onInitialized: (project: DesktopProject) => void
}) {
  const [branches, setBranches] = useState<Branch[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    setBranches([])
    setError("")
    if (project.isGit) void graphqlRequest<{ branches: Branch[] }>(
      "query($projectId: ID!) { branches(projectId: $projectId) { name ref current } }", { projectId: project.id },
    ).then(({ branches }) => { if (active) setBranches(branches) })
      .catch(() => { if (active) setError("Could not load branches. Reopen this project.") })
    return () => { active = false }
  }, [project.id, project.isGit])

  async function initialize() {
    setBusy(true)
    setError("")
    try {
      const { initializeProject } = await graphqlRequest<{ initializeProject: DesktopProject }>(
        "mutation($projectId: ID!) { initializeProject(projectId: $projectId) { id name path isGit } }", { projectId: project.id },
      )
      onInitialized(initializeProject)
    } catch { setError("Could not initialize Git. Check folder permissions and try again.") }
    finally { setBusy(false) }
  }

  return <div className="workspace-setup">
    {!project.isGit ? <>
      <p>This folder has no Git repository. Initialize it to start a project thread. No commit is created.</p>
      <button className="secondary-action" disabled={busy} onClick={() => void initialize()}>{busy ? "Initializing…" : "Initialize Git repository"}</button>
    </> : <>
      <label>Workspace<select value={choice.mode} onChange={(event) => onChange({ mode: event.target.value as WorkspaceChoice["mode"] })}>
        <option value="current">Current checkout</option>
        <option value="worktree" disabled={branches.length === 0}>New isolated worktree</option>
      </select></label>
      {choice.mode === "worktree" && <>
        <label>Starting branch<select value={choice.sourceRef ?? branches.find((branch) => branch.current)?.ref ?? branches[0]?.ref ?? ""} onChange={(event) => onChange({ ...choice, sourceRef: event.target.value })}>
          {branches.map((branch) => <option key={branch.ref} value={branch.ref}>{branch.name}</option>)}
        </select></label>
        <label>New branch (optional)<input placeholder="feature/my-change" value={choice.newBranch ?? ""} onChange={(event) => onChange({ ...choice, newBranch: event.target.value || undefined })} /></label>
        <p>Your original checkout stays in place. With no branch name, the worktree uses a detached HEAD.</p>
      </>}
    </>}
    {error && <p role="alert">{error}</p>}
  </div>
}
