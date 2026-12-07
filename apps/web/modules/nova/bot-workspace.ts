import { execFile } from "node:child_process"
import { mkdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"

/**
 * Phase 4 (docs/nova-bot-plan.md): per-surface git workspaces for bot runs.
 * Each agent session gets a persistent clone under ~/.nova/bot-workspaces/
 * authenticated with a short-lived GitHub App installation token, so the
 * connected coding agent can fetch/push/PR directly with plain git.
 *
 * All side effects are injectable so unit tests never touch git or GitHub.
 */

export type BotWorkspaceRequest = {
  agentSessionId: string
  /** owner/repo clone source (the PR head repo for pull requests). */
  repository: string
  /** GitHub App installation id used to mint the clone/push token. */
  installationId: number
  /** Pull request number — checks out the PR head ref when set. */
  pullNumber?: number | null
}

export type BotWorkspaceResult = {
  workdir: string
  /** Repository actually cloned (differs for fork-head PRs). */
  repository: string
  /** Checked-out ref description (branch or sha), null for default branch. */
  ref: string | null
}

export type BotWorkspaceDeps = {
  mintToken: (installationId: number) => Promise<{ token: string }>
  fetchPullRequest: (input: {
    token: string
    repository: string
    number: number
  }) => Promise<{ headBranch: string | null; headSha: string | null; headRepository: string | null }>
  runGit: (args: string[]) => Promise<void>
  pathExists: (path: string) => Promise<boolean>
  makeDir: (path: string) => Promise<void>
  baseDir: () => string
}

const execFileAsync = promisify(execFile)

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/
const REF_PATTERN = /^[\w][\w./-]*$/

function sanitizeDirName(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_-]/g, "_")
  return cleaned || "workspace"
}

async function defaultPathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

const defaultDeps: BotWorkspaceDeps = {
  mintToken: async (installationId) => {
    const { createGitHubInstallationToken } = await import("./providers/github")
    return createGitHubInstallationToken(installationId)
  },
  fetchPullRequest: async (input) => {
    const { getGitHubPullRequestHead } = await import("./providers/github")
    return getGitHubPullRequestHead(input)
  },
  runGit: async (args) => {
    await execFileAsync("git", args)
  },
  pathExists: defaultPathExists,
  makeDir: async (path) => {
    await mkdir(path, { recursive: true })
  },
  baseDir: () =>
    process.env.NOVA_BOT_WORKSPACES_DIR?.trim()
    || join(homedir(), ".nova", "bot-workspaces"),
}

export async function provisionBotWorkspace(
  request: BotWorkspaceRequest,
  deps: BotWorkspaceDeps = defaultDeps,
): Promise<BotWorkspaceResult | null> {
  const repository = request.repository.trim()
  if (!REPO_PATTERN.test(repository)) return null

  const { token } = await deps.mintToken(request.installationId)

  // Pull requests clone the head repo (forks included) and check out the
  // head sha; issues/mentions clone the base repo default branch.
  let cloneRepo = repository
  let branch: string | null = null
  let sha: string | null = null
  if (request.pullNumber) {
    try {
      const head = await deps.fetchPullRequest({
        token,
        repository,
        number: request.pullNumber,
      })
      if (head.headRepository && REPO_PATTERN.test(head.headRepository)) {
        cloneRepo = head.headRepository
      }
      branch = head.headBranch && REF_PATTERN.test(head.headBranch) ? head.headBranch : null
      sha = head.headSha && REF_PATTERN.test(head.headSha) ? head.headSha : null
    } catch {
      // PR lookup failed — fall back to the base repo default branch.
    }
  }

  const workdir = join(deps.baseDir(), sanitizeDirName(request.agentSessionId))
  const cloneUrl = `https://x-access-token:${token}@github.com/${cloneRepo}.git`
  const cleanUrl = `https://github.com/${cloneRepo}.git`

  if (!(await deps.pathExists(join(workdir, ".git")))) {
    await deps.makeDir(deps.baseDir())
    await deps.runGit(["clone", "--quiet", "--depth", "1", cloneUrl, workdir])
  }

  // Bearer-token auth via http.extraheader keeps the credential out of
  // remote.origin.url and covers fetch/push/pull-request git operations.
  await deps.runGit(["-C", workdir, "remote", "set-url", "origin", cleanUrl])
  await deps.runGit([
    "-C", workdir, "config", "--local",
    "http.https://github.com/.extraheader", `AUTHORIZATION: bearer ${token}`,
  ])
  await deps.runGit(["-C", workdir, "config", "user.name", "Nova Bot"])
  await deps.runGit(["-C", workdir, "config", "user.email", "nova-bot@users.noreply.github.com"])

  // Fetch the advertised head branch (raw SHAs are not always fetchable),
  // then pin the exact head sha when it is present in the shallow fetch.
  const target = branch ?? sha
  if (target) {
    try {
      await deps.runGit(["-C", workdir, "fetch", "--quiet", "--depth", "1", "origin", target])
      if (branch) {
        await deps.runGit(["-C", workdir, "checkout", "--quiet", "-B", branch, "FETCH_HEAD"])
        if (sha) {
          try {
            await deps.runGit(["-C", workdir, "checkout", "--quiet", sha])
          } catch {
            // Sha not in the shallow fetch — stay on the branch tip.
          }
        }
      } else {
        await deps.runGit(["-C", workdir, "checkout", "--quiet", "FETCH_HEAD"])
      }
    } catch {
      // Ref no longer advertised (force-push, deleted branch) — keep the
      // existing checkout rather than failing the whole turn.
    }
  }

  return {
    workdir,
    repository: cloneRepo,
    ref: sha ?? branch,
  }
}
