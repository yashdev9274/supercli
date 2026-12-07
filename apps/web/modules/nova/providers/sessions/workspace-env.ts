/** Bot workspace turns (cwd set) get the deployment GitHub token so the
 *  agent can use `gh` and git API calls; chat-lane turns never see it. */
export function workspaceGitHubEnv(cwd?: string): Record<string, string> {
  if (!cwd) return {}
  const token = process.env.GITHUB_TOKEN?.trim()
  return token ? { GH_TOKEN: token, GITHUB_TOKEN: token } : {}
}
