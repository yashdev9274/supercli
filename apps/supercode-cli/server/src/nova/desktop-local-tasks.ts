import { homedir } from "node:os"

import { spawnCodex, type CodexRpc } from "./codex-rpc"
import { resolveCodexProfile } from "./profile"
import { LocalCodexRuntime, type LocalEvent } from "./runtime"
import { desktopWorkspaces } from "./desktop-workspaces"

const agents = new Map<LocalCodexRuntime, CodexRpc>()
function runtime(path: string) {
  const profile = resolveCodexProfile("existing")
  // Start outside the project to avoid loading its startup configuration.
  const rpc = spawnCodex(profile.path, homedir(), profile.mode)
  const agent = new LocalCodexRuntime(rpc, path, "Bound Nova workspace", profile.mode)
  agents.set(agent, rpc)
  return agent
}

async function close(agent: LocalCodexRuntime) {
  const rpc = agents.get(agent)
  agent.close()
  try { await rpc?.waitForExit?.() } finally { agents.delete(agent) }
}

export const desktopLocalTasks = {
  close() { for (const agent of agents.keys()) agent.close() },
  async models(sessionId: string) {
    const workspace = await desktopWorkspaces.access(sessionId)
    const agent = runtime(workspace.path)
    try { return await agent.models() } finally { await close(agent) }
  },
  async execute(input: { sessionId: string; content: string; model: string; signal: AbortSignal }, emit: (event: LocalEvent) => void) {
    const workspace = await desktopWorkspaces.access(input.sessionId)
    input.signal.throwIfAborted()
    const agent = runtime(workspace.path)
    const abort = () => agent.close()
    input.signal.addEventListener("abort", abort, { once: true })
    try {
      input.signal.throwIfAborted()
      await agent.turn({ content: input.content, model: input.model }, input.sessionId, input.signal, emit)
    } finally { input.signal.removeEventListener("abort", abort); await close(agent) }
  },
}
