import { realpath, stat } from "node:fs/promises"
import { isAbsolute } from "node:path"
import { randomUUID } from "node:crypto"
import { workspacePatchChangesSchema } from "@super/nova/workspace-patch"
import { desktopBindingResultSchema, desktopBindInputSchema, desktopEditInputSchema, desktopFilePathSchema, desktopIdSchema, desktopPublishInputSchema, desktopWorktreeContextSchema, type DesktopBinding, type DesktopEditPreview } from "@super/nova/desktop"

import { desktopApi, type DesktopApiOptions } from "./desktop-api"
import { desktopAuth } from "./desktop-auth"
import { NovaWorkspaceGit, type Workspace } from "./workspaces/git"

const sameBinding = (a: DesktopBinding, b: DesktopBinding) =>
  a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.sourceRef === b.sourceRef && a.baseSha === b.baseSha && a.mode === b.mode
const bindingOf = (workspace: Workspace): DesktopBinding => ({ workspaceId: workspace.id, projectId: workspace.projectId, sourceRef: workspace.sourceRef, baseSha: workspace.baseSha, mode: workspace.mode })

export function createDesktopWorkspaces(options: DesktopApiOptions & { home?: string } = {}) {
  const roots = new Set<string>()
  const edits = new Map<string, { sessionId: string; workspaceId: string; preview: DesktopEditPreview }>()
  const publications = new Map<string, { sessionId: string; workspaceId?: string; expiresAt: string }>()
  const patches = new Map<string, { sessionId: string; workspaceId: string; hash: string; expiresAt: string; token: string }>()
  const reverts = new Map<string, { sessionId: string; workspaceId: string; hash: string; expiresAt: string; token: string }>()
  async function patchToken() {
    const token = (await (options.readToken ?? desktopAuth.token)())?.access_token
    if (!token) throw new Error("Sign in before reviewing local changes")
    return token
  }
  const engine = () => new NovaWorkspaceGit({ roots: [...roots], home: options.home })
  async function remoteBinding(sessionId: string): Promise<DesktopBinding | null> {
    desktopIdSchema.parse(sessionId)
    const response = await desktopApi(`/sessions/${sessionId}/workspace`, options)
    if (!response.ok) throw new Error("Could not verify this thread’s workspace. Reconnect before sending.")
    return desktopBindingResultSchema.parse(await response.json()).binding
  }
  async function localWorkspace(sessionId: string) {
    const binding = await remoteBinding(sessionId)
    if (!binding) return null
    const granted = (await engine().listProjects()).some((project) => project.id === binding.projectId && roots.has(project.path))
    if (!granted) throw new Error("Reopen this thread’s original project before continuing. Cloud fallback is disabled.")
    const workspace = await engine().lookup(sessionId)
    if (!workspace || !sameBinding(binding, bindingOf(workspace))) throw new Error("Reopen this thread’s original project before continuing. Cloud fallback is disabled.")
    return workspace
  }
  async function grantedProject(projectId: string) {
    desktopIdSchema.parse(projectId)
    const git = engine()
    const project = (await git.listProjects()).find((project) => project.id === projectId && roots.has(project.path))
    if (!project) throw new Error("Reopen the project to grant access")
    return { git, project }
  }
  async function requiredWorkspace(sessionId: string) {
    const workspace = await localWorkspace(sessionId)
    if (!workspace) throw new Error("This thread has no local workspace")
    return workspace
  }
  /**
   * Agent-facing workspace resolution: the session's bound workspace by
   * default, or an extra worktree the agent created for this session
   * (threadId `${sessionId}-*`, same granted project).
   */
  async function agentWorkspace(sessionId: string, workspaceId?: string) {
    const primary = await requiredWorkspace(sessionId)
    if (!workspaceId || workspaceId === primary.id) return primary
    desktopIdSchema.parse(workspaceId)
    const candidate = await engine().get(workspaceId)
    if (candidate.projectId !== primary.projectId || !candidate.threadId.startsWith(sessionId + "-")) throw new Error("Workspace does not belong to this thread")
    return candidate
  }
  return {
    clear() { roots.clear(); edits.clear(); publications.clear(); patches.clear(); reverts.clear() },
    access: requiredWorkspace,
    async agentWorkspace(sessionId: string, workspaceId?: string) {
      return agentWorkspace(sessionId, workspaceId)
    },
    async agentFiles(sessionId: string, workspaceId?: string) {
      const workspace = await agentWorkspace(sessionId, workspaceId)
      return engine().files(workspace.id)
    },
    async agentRead(sessionId: string, workspaceId: string | undefined, path: string) {
      desktopFilePathSchema.parse(path)
      const workspace = await agentWorkspace(sessionId, workspaceId)
      const text = await engine().read(workspace.id, path)
      return text
    },
    async agentStatus(sessionId: string, workspaceId?: string) {
      const workspace = await agentWorkspace(sessionId, workspaceId)
      const git = engine()
      const { paths: _paths, ...status } = await git.inspect(workspace.id, 4000)
      return {
        workspaceId: workspace.id, projectId: workspace.projectId, path: workspace.path,
        mode: workspace.mode, branch: workspace.branch, threadId: workspace.threadId,
        head: status.head, files: status.files,
        diff: status.diff.slice(0, 100_000), diffTruncated: status.diff.length > 100_000,
        pendingPatch: await git.pendingPatch(workspace.id),
      }
    },
    async agentNewWorktree(sessionId: string, value: { branch?: string; name?: string }) {
      const binding = await remoteBinding(sessionId)
      if (!binding) throw new Error("This thread has no local workspace")
      await localWorkspace(sessionId)
      const git = engine()
      const project = (await git.listProjects()).find((entry) => entry.id === binding.projectId && roots.has(entry.path))
      if (!project?.isGit) throw new Error("This thread's project is not a granted Git repository")
      const branches = await git.branches(project.id)
      const sourceRef = branches.find((branch) => branch.current)?.ref ?? branches.find((branch) => !branch.remote)?.ref ?? branches[0]?.ref
      if (!sourceRef) throw new Error("Project has no branch to base a worktree on")
      const slug = (value.name ?? "agent").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "agent"
      const suffix = randomUUID().slice(0, 8)
      const workspace = await git.create({
        projectId: project.id, threadId: `${sessionId}-${suffix}`, mode: "worktree",
        sourceRef, newBranch: value.branch ?? `nova/${slug}-${suffix}`,
      })
      return { workspaceId: workspace.id, path: workspace.path, branch: workspace.branch, threadId: workspace.threadId }
    },
    async agentCheckpoints(sessionId: string, workspaceId?: string) {
      const workspace = await agentWorkspace(sessionId, workspaceId)
      return engine().checkpoints(workspace.id)
    },
    async agentCheckpoint(sessionId: string, workspaceId?: string) {
      const workspace = await agentWorkspace(sessionId, workspaceId)
      return engine().checkpoint(workspace.id)
    },
    async agentPreviewRevert(value: { sessionId: string; workspaceId?: string; checkpointSha: string }) {
      const token = await patchToken()
      const workspace = await agentWorkspace(value.sessionId, value.workspaceId)
      for (const [id, preview] of reverts) if (Date.parse(preview.expiresAt) <= Date.now()) reverts.delete(id)
      if (reverts.size >= 50) throw new Error("Too many revert previews")
      const preview = await engine().previewRevert(workspace.id, value.checkpointSha)
      if (await patchToken() !== token) throw new Error("Account changed; review the revert again")
      reverts.set(preview.id, { sessionId: value.sessionId, workspaceId: workspace.id, hash: preview.hash, expiresAt: preview.expiresAt, token })
      return preview
    },
    async agentRevert(sessionId: string, previewId: string) {
      const stored = reverts.get(previewId)
      if (!stored || stored.sessionId !== sessionId || Date.parse(stored.expiresAt) <= Date.now() || stored.token !== await patchToken()) throw new Error("Revert preview expired or belongs to another thread or account")
      const workspace = await agentWorkspace(sessionId, stored.workspaceId)
      if (workspace.id !== stored.workspaceId) throw new Error("Workspace identity changed")
      reverts.delete(previewId)
      return engine().revert(workspace.id, previewId, stored.hash)
    },
    async previewPatch(value: { sessionId: string; workspaceId?: string; changes: unknown }) {
      const changes = workspacePatchChangesSchema.parse(value.changes)
      const token = await patchToken()
      const workspace = await agentWorkspace(value.sessionId, value.workspaceId)
      for (const [id, preview] of patches) if (Date.parse(preview.expiresAt) <= Date.now()) patches.delete(id)
      if (patches.size >= 50) throw new Error("Too many patch previews")
      const preview = await engine().previewPatch(workspace.id, changes)
      if (await patchToken() !== token) throw new Error("Account changed; review the patch again")
      patches.set(preview.id, { sessionId: value.sessionId, workspaceId: workspace.id, hash: preview.hash, expiresAt: preview.expiresAt, token })
      return preview
    },
    async applyPatch(sessionId: string, previewId: string) {
      const preview = patches.get(previewId)
      const workspace = await agentWorkspace(sessionId, preview?.workspaceId)
      if (!preview || preview.sessionId !== sessionId || preview.workspaceId !== workspace.id || Date.parse(preview.expiresAt) <= Date.now() || preview.token !== await patchToken()) throw new Error("Patch preview expired or belongs to another thread or account")
      patches.delete(previewId)
      return engine().applyPatch(workspace.id, previewId, preview.hash)
    },
    async acknowledgePatch(sessionId: string, previewId: string) {
      const workspace = await requiredWorkspace(sessionId)
      return engine().acknowledgePatch(workspace.id, previewId)
    },
    async previewPublish(value: unknown) {
      const raw = value as Record<string, unknown>
      const workspaceId = typeof raw.workspaceId === "string" ? raw.workspaceId : undefined
      const { sessionId, ...input } = desktopPublishInputSchema.parse(value)
      const workspace = await agentWorkspace(sessionId, workspaceId)
      for (const [id, preview] of publications) if (Date.parse(preview.expiresAt) <= Date.now()) publications.delete(id)
      if (publications.size >= 50) throw new Error("Too many publication previews")
      const preview = await engine().preview({ ...input, workspaceId: workspace.id })
      if (preview.diff.length > 100_000) throw new Error("Publication preview exceeds 100,000 characters; select fewer files")
      publications.set(preview.id, { sessionId, workspaceId: workspace.id, expiresAt: preview.expiresAt })
      return preview
    },
    async publish(sessionId: string, previewId: string) {
      const preview = publications.get(previewId)
      await agentWorkspace(sessionId, preview?.workspaceId)
      if (!preview || preview.sessionId !== sessionId || Date.parse(preview.expiresAt) <= Date.now()) throw new Error("Publication preview expired or belongs to another thread")
      // A failed/uncertain publication is never automatically retried.
      publications.delete(previewId)
      return engine().publish({ previewId })
    },
    async revoke(projectId: string) {
      const { project } = await grantedProject(projectId)
      roots.delete(project.path)
      edits.clear()
      patches.clear()
      reverts.clear()
      return true
    },
    async branches(projectId: string) {
      const { git } = await grantedProject(projectId)
      return git.branches(projectId)
    },
    async initialize(projectId: string) {
      const { git } = await grantedProject(projectId)
      return git.initialize(projectId)
    },
    async read(sessionId: string, path: string) {
      desktopFilePathSchema.parse(path)
      const workspace = await requiredWorkspace(sessionId)
      const content = await engine().read(workspace.id, path)
      if (Buffer.byteLength(content) > 32_000) throw new Error("Editor supports files up to 32,000 UTF-8 bytes")
      return { path, content }
    },
    async previewEdit(value: unknown) {
      const { sessionId, path, content } = desktopEditInputSchema.parse(value)
      const workspace = await requiredWorkspace(sessionId)
      const before = await engine().read(workspace.id, path)
      if (Buffer.byteLength(before) > 32_000) throw new Error("Editor supports files up to 32,000 UTF-8 bytes")
      for (const [id, edit] of edits) if (Date.parse(edit.preview.expiresAt) <= Date.now()) edits.delete(id)
      if (edits.size >= 50) throw new Error("Too many edit previews; wait for older previews to expire")
      const preview = { id: randomUUID(), path, before, after: content, expiresAt: new Date(Date.now() + 300_000).toISOString() }
      edits.set(preview.id, { sessionId, workspaceId: workspace.id, preview })
      return preview
    },
    async applyEdit(sessionId: string, previewId: string) {
      const workspace = await requiredWorkspace(sessionId)
      const edit = edits.get(previewId)
      if (!edit || edit.sessionId !== sessionId || edit.workspaceId !== workspace.id || Date.parse(edit.preview.expiresAt) <= Date.now()) throw new Error("Edit preview expired or belongs to another thread")
      edits.delete(previewId)
      await engine().compareAndWrite(workspace.id, edit.preview.path, edit.preview.before, edit.preview.after)
      return true
    },
    // Invoked only by the native picker endpoint, never through GraphQL.
    async grant(path: string) {
      if (!isAbsolute(path) || !(await stat(path)).isDirectory()) throw new Error("Choose a project directory")
      const root = await realpath(path)
      if (!roots.has(root) && roots.size >= 100) throw new Error("Too many project grants")
      roots.add(root)
      return (await engine().listProjects()).find((project) => project.path === root)
    },
    async projects() {
      return (await engine().listProjects()).filter((project) => roots.has(project.path))
    },
    async bind(value: unknown) {
      const { sessionId, projectId, mode, sourceRef, newBranch } = desktopBindInputSchema.parse(value)
      const existing = await remoteBinding(sessionId)
      if (existing) {
        if (existing.projectId !== projectId) throw new Error("This thread already belongs to another project")
        if (existing.mode !== mode || (sourceRef !== undefined && existing.sourceRef !== sourceRef)) throw new Error("This thread already belongs to another workspace")
        const workspace = await localWorkspace(sessionId)
        if (newBranch && workspace?.branch !== newBranch) throw new Error("This thread already belongs to another branch")
        return workspace ? { ...bindingOf(workspace), threadId: sessionId, path: workspace.path, branch: workspace.branch } : null
      }
      const git = engine()
      const prior = await git.lookup(sessionId)
      if (prior && prior.projectId !== projectId) throw new Error("This thread already belongs to another project")
      const project = (await git.listProjects()).find((project) => project.id === projectId)
      if (!project?.isGit || !roots.has(project.path)) throw new Error("Choose an initialized Git project")
      const branches = await git.branches(projectId)
      const currentRef = branches.find((branch) => branch.current)?.ref ?? ""
      if (mode === "current" && (newBranch || (sourceRef !== undefined && sourceRef !== currentRef))) throw new Error("Current checkout must use its current branch; choose an isolated worktree for another branch")
      if (prior && (prior.mode !== mode || (sourceRef !== undefined && prior.sourceRef !== sourceRef))) throw new Error("Thread already belongs to another workspace")
      const workspace = prior ?? await git.create({ projectId, threadId: sessionId, mode, sourceRef: sourceRef ?? (mode === "current" ? currentRef : currentRef || branches[0]?.ref) ?? "", ...(newBranch ? { newBranch } : {}) })
      const binding = bindingOf(workspace)
      const response = await desktopApi(`/sessions/${sessionId}/workspace`, options, { binding })
      if (!response.ok) throw new Error("Could not bind this project. Check the thread before retrying.")
      const result = desktopBindingResultSchema.parse(await response.json())
      if (!result.binding || !sameBinding(binding, result.binding)) throw new Error("Workspace binding changed; reload this thread")
      return { ...binding, threadId: sessionId, path: workspace.path, branch: workspace.branch }
    },
    async inspect(sessionId: string) {
      desktopIdSchema.parse(sessionId)
      const workspace = await localWorkspace(sessionId)
      if (!workspace) return null
      const git = engine()
      const { paths, ...status } = await git.inspect(workspace.id, 4000)
      return { ...bindingOf(workspace), threadId: sessionId, path: workspace.path, branch: status.branch, paths, diff: status.diff.slice(0, 100_000), diffTruncated: status.diff.length > 100_000, files: status.files, pendingPatch: await git.pendingPatch(workspace.id) }
    },
    async prepare(sessionId: string, content: string) {
      const workspace = await localWorkspace(sessionId)
      if (!workspace) return {}
      const git = engine()
      // A bounded preview only; list_files discovers the full workspace on demand.
      const paths = (await git.files(workspace.id)).slice(0, 4000)
      const localWorktree = desktopWorktreeContextSchema.parse({ sourceRef: workspace.sourceRef, baseSha: workspace.baseSha, paths })
      return { localWorktree, localAttachments: [] }
    },
  }
}

export const desktopWorkspaces = createDesktopWorkspaces()
