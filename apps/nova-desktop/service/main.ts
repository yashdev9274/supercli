import { createInterface } from "node:readline"
import { homedir } from "node:os"
import { mkdir, lstat, chmod, realpath } from "node:fs/promises"
import { resolve, basename, isAbsolute } from "node:path"
import { z } from "zod"

import { desktopAuth } from "../../supercode-cli/server/src/nova/desktop-auth"
import { startWorkspaceCompanion } from "../../supercode-cli/server/src/nova/workspaces/server"
import { NovaWorkspaceGit } from "../../supercode-cli/server/src/nova/workspaces/git"
import { DesktopComputerAgent } from "../../supercode-cli/server/src/nova/cua/desktop-computer"
import { startCompanion } from "../../supercode-cli/server/src/nova/server"
import { spawnCodex } from "../../supercode-cli/server/src/nova/codex-rpc"
import { resolveCodexProfile } from "../../supercode-cli/server/src/nova/profile"
import { LocalCodexRuntime } from "../../supercode-cli/server/src/nova/runtime"
import { FolderGrants } from "./folders"
import { createTerminalBridge } from "./pty"
import { openSystemTerminal, terminalRequestSchema } from "./terminal"
import { createLoginReturn } from "./login-return"
import { createGateway, DESKTOP_VERSION } from "./gateway"
import { createDesktopAgentTurns } from "./local-agents"
import { createCursorLogin } from "./cursor-login"

const bootstrap = z.object({ secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/), assets: z.string(), port: z.number().int().min(1024).max(65535), credential: z.unknown().optional() }).strict()
const lines = createInterface({ input: process.stdin })
const timer = setTimeout(() => process.exit(1), 10000)
lines.once("line", async line => {
  clearTimeout(timer)
  try {
    const input = bootstrap.parse(JSON.parse(line))
    const origin = `http://127.0.0.1:${input.port}`
    const desktopComputer = new DesktopComputerAgent()
    const folders = new FolderGrants(resolve(homedir(), ".nova/desktop-folder-grants.json"))
    await folders.restore()
    const cursorLogin = createCursorLogin()
    let localCodex: Awaited<ReturnType<typeof startCompanion>> | null = null
    let engine = new NovaWorkspaceGit({ roots: folders.paths() })
    const localAgents = createDesktopAgentTurns(async id => {
      if (id) return (await engine.get(id)).path
      const workspace = resolve(homedir(), ".nova/local-agent-workspace")
      await mkdir(workspace, { recursive: true, mode: 0o700 })
      return realpath(workspace)
    })
    const resolveTerminalPath = async (input: unknown) => {
      const target = terminalRequestSchema.parse(input)
      return target.workspaceId
        ? (await engine.get(target.workspaceId)).path
        : folders.root(target.folderId!)
    }
    const terminalBridge = createTerminalBridge(resolveTerminalPath)
    // The original companion validates every operation's schema and Git permissions.
    const service = new Proxy({} as NovaWorkspaceGit, { get: (_, key: keyof NovaWorkspaceGit) => {
      const method = engine[key]
      return typeof method === "function" ? method.bind(engine) : method
    } })
    let companion = startWorkspaceCompanion({ roots: [resolve(input.assets)], origins: [origin], port: 0, service })
    let companionOrigin = `http://127.0.0.1:${companion.server.port}`
    let pairing: { token: string; expiresAt: string } | null = null
    const loginReturn = createLoginReturn(async (state, token) => {
      const response = await handler(new Request(`${origin}/desktop/auth/callback?state=${encodeURIComponent(state)}&token=${encodeURIComponent(token)}`, { headers: { Host: new URL(origin).host } }))
      return response ?? new Response("Not found", { status: 404 })
    })
    // NOVA_HOSTED_ORIGIN points API proxying at a local dev server (e.g.
    // http://localhost:3003) so unreleased /api/nova routes resolve there.
    let hostedOrigin: string | undefined
    try {
      hostedOrigin = process.env.NOVA_HOSTED_ORIGIN ? new URL(process.env.NOVA_HOSTED_ORIGIN).origin : undefined
    } catch { /* Invalid override — fall back to the hosted origin. */ }
    const handler = createGateway({
      secret: input.secret, assets: input.assets, origin, hostedOrigin,
      computerSetup: () => desktopComputer.setupStatus(),
      localAgentTurn: (value, signal) => localAgents.run(value, signal),
      cursorLogin,
      browserLogin: state => loginReturn.start(state),
      restore: input.credential ? z.object({ cookies: z.array(z.tuple([z.string().min(1).max(200), z.string().max(16000)])).max(20) }).strict().parse(input.credential) : undefined,
      onHarnessToken: token => desktopAuth.restore(token ? { access_token: token, expiresAt: null, source: "cli" } : null),
      auth: {
        status: () => desktopAuth.status(),
        signOut: async () => { cursorLogin.close(); localAgents.close(); await desktopComputer.disconnect(); await localCodex?.close(); localCodex = null; await folders.clear(); engine = new NovaWorkspaceGit({ roots: [] }); desktopAuth.restore(null); return { signedOut: true } },
      }, folders,
      startLocalCodex: async path => {
        await localCodex?.close(); localCodex = null
        if (!isAbsolute(path)) throw new Error("Choose a workspace directory")
        const workspace = await realpath(path)
        if (!(await lstat(workspace)).isDirectory()) throw new Error("Choose a workspace directory")
        const profile = resolveCodexProfile("isolated")
        await mkdir(profile.path, { recursive: true, mode: 0o700 })
        const metadata = await lstat(profile.path)
        if (metadata.isSymbolicLink() || !metadata.isDirectory() || (typeof process.getuid === "function" && metadata.uid !== process.getuid())) throw new Error("Unsafe Nova Codex profile")
        await chmod(profile.path, 0o700)
        const rpc = spawnCodex(profile.path, homedir(), "isolated")
        const runtime = new LocalCodexRuntime(rpc, workspace, basename(workspace), "isolated")
        try {
          localCodex = await startCompanion({ origin, port: 0, runtime, workspace })
          return { port: localCodex.port, code: localCodex.pairingCode }
        } catch { runtime.close(); throw new Error("Local companion could not start") }
      },
      grant: async path => {
        const grant = await folders.grant(path)
        engine = new NovaWorkspaceGit({ roots: folders.paths() })
        return { id: grant.id, name: grant.name }
      },
      terminal: async input => openSystemTerminal(await resolveTerminalPath(input)),
      terminalBridge,
      workspace: async (path, body) => {
        if (pairing && Date.parse(pairing.expiresAt) <= Date.now()) {
          companion.stop()
          companion = startWorkspaceCompanion({ roots: [resolve(input.assets)], origins: [origin], port: 0, service })
          companionOrigin = `http://127.0.0.1:${companion.server.port}`
          pairing = null
        }
        if (!pairing) {
          const response = await fetch(`${companionOrigin}/pair`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ code: companion.code }) })
          if (!response.ok) throw new Error("Companion pairing failed")
          pairing = await response.json()
        }
        return fetch(`${companionOrigin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", Authorization: `Bearer ${pairing!.token}` }, body: JSON.stringify(body), redirect: "error" })
      },
    })
    const server = Bun.serve({ hostname: "127.0.0.1", port: input.port, maxRequestBodySize: 12 * 1024 * 1024, idleTimeout: 0, fetch: handler, websocket: terminalBridge.websocket })
    desktopComputer.start()
    process.stdout.write(JSON.stringify({ type: "ready", port: server.port, protocolVersion: DESKTOP_VERSION }) + "\n")
    let stopping = false
    const stop = () => {
      if (stopping) return
      stopping = true
      cursorLogin.close(); localAgents.close(); loginReturn.close(); companion.stop(); terminalBridge.closeAll(); server.stop(true)
      void Promise.allSettled([desktopComputer.stop(), localCodex?.close()]).finally(() => { lines.close(); process.exit(0) })
    }
    process.once("SIGTERM", stop); process.once("SIGINT", stop); lines.once("close", stop)
  } catch {
    process.stderr.write("Nova gateway startup failed\n")
    process.exit(1)
  }
})
