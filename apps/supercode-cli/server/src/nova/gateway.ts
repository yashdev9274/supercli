import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { randomBytes } from "node:crypto"
import { z } from "zod"

import { desktopWorkspaces } from "./desktop-workspaces"

/**
 * Nova Agent Gateway — a localhost MCP (streamable HTTP) server that gives
 * external coding agents (Codex app-server today) access to Nova's tool
 * surface. Each desktop session gets an unguessable token in the URL path;
 * the server binds 127.0.0.1 only. Tools execute through the same
 * desktopWorkspaces guards as the rest of the desktop surface.
 */

// bun cannot resolve @modelcontextprotocol/sdk subpath exports; load ESM dist directly.
const SDK_ROOT = new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm", import.meta.url).href

let sdk: { McpServer: any; StreamableHTTPServerTransport: any } | null = null
async function ensureSdk() {
  if (sdk) return sdk
  const [mcp, transport] = await Promise.all([
    import(`${SDK_ROOT}/server/mcp.js`),
    import(`${SDK_ROOT}/server/streamableHttp.js`),
  ])
  sdk = { McpServer: mcp.McpServer, StreamableHTTPServerTransport: transport.StreamableHTTPServerTransport }
  return sdk
}

type ToolDeps = { sessionId: string }

const MAX_READ_CHARS = 50_000
const MAX_FILES = 2_000

async function buildServer(deps: ToolDeps) {
  const { McpServer } = await ensureSdk()
  const server = new McpServer({ name: "nova-gateway", version: "1.0.0" })

  server.registerTool("nova_workspace_files", {
    description: "List files in a Nova workspace owned by this session. Omit workspaceId for the session's bound workspace, or pass one returned by nova_workspace_new_worktree.",
    inputSchema: { workspaceId: z.string().max(128).optional() },
  }, async ({ workspaceId }: { workspaceId?: string }) => {
    const files = await desktopWorkspaces.agentFiles(deps.sessionId, workspaceId)
    const list = Array.isArray(files) ? files.slice(0, MAX_FILES) : files
    return { content: [{ type: "text", text: JSON.stringify(list) }] }
  })

  server.registerTool("nova_workspace_read", {
    description: "Read a UTF-8 file from a Nova workspace owned by this session. Path is relative to the workspace root.",
    inputSchema: { path: z.string().min(1).max(1_000), workspaceId: z.string().max(128).optional() },
  }, async ({ path, workspaceId }: { path: string; workspaceId?: string }) => {
    const text = await desktopWorkspaces.agentRead(deps.sessionId, workspaceId, path)
    const truncated = text.length > MAX_READ_CHARS
    const body = truncated ? `${text.slice(0, MAX_READ_CHARS)}\n…[truncated]` : text
    return { content: [{ type: "text", text: body }] }
  })

  server.registerTool("nova_workspace_status", {
    description: "Git status of a Nova workspace owned by this session: HEAD, branch, changed files, and a bounded diff.",
    inputSchema: { workspaceId: z.string().max(128).optional() },
  }, async ({ workspaceId }: { workspaceId?: string }) => {
    const status = await desktopWorkspaces.agentStatus(deps.sessionId, workspaceId)
    return { content: [{ type: "text", text: JSON.stringify(status).slice(0, MAX_READ_CHARS) }] }
  })

  server.registerTool("nova_workspace_new_worktree", {
    description: "Create an additional Git worktree for this session's project on a new branch. Returns a workspaceId usable with the other workspace tools. Use for parallel/isolated work; the session's bound workspace is unchanged.",
    inputSchema: {
      branch: z.string().min(1).max(200).optional(),
      name: z.string().min(1).max(80).optional(),
    },
  }, async (args: { branch?: string; name?: string }) => {
    const result = await desktopWorkspaces.agentNewWorktree(deps.sessionId, args)
    return { content: [{ type: "text", text: JSON.stringify(result) }] }
  })

  server.registerTool("nova_workspace_checkpoint", {
    description: "Snapshot the full state of a Nova workspace as a restorable checkpoint. Returns {id, sha}; pass sha to nova_workspace_preview_revert to undo later changes.",
    inputSchema: { workspaceId: z.string().max(128).optional() },
  }, async ({ workspaceId }: { workspaceId?: string }) => {
    const result = await desktopWorkspaces.agentCheckpoint(deps.sessionId, workspaceId)
    return { content: [{ type: "text", text: JSON.stringify(result) }] }
  })

  server.registerTool("nova_workspace_checkpoints", {
    description: "List restorable checkpoints for a Nova workspace owned by this session, newest last.",
    inputSchema: { workspaceId: z.string().max(128).optional() },
  }, async ({ workspaceId }: { workspaceId?: string }) => {
    const result = await desktopWorkspaces.agentCheckpoints(deps.sessionId, workspaceId)
    return { content: [{ type: "text", text: JSON.stringify(result).slice(0, MAX_READ_CHARS) }] }
  })

  server.registerTool("nova_workspace_preview_revert", {
    description: "Preview reverting a workspace to a checkpoint. Returns a diff plus files that will be deleted. Does NOT revert — show the user, then call nova_workspace_revert only after they approve.",
    inputSchema: { checkpointSha: z.string().min(4).max(128), workspaceId: z.string().max(128).optional() },
  }, async ({ checkpointSha, workspaceId }: { checkpointSha: string; workspaceId?: string }) => {
    const preview = await desktopWorkspaces.agentPreviewRevert({ sessionId: deps.sessionId, workspaceId, checkpointSha })
    return { content: [{ type: "text", text: JSON.stringify(preview).slice(0, MAX_READ_CHARS) }] }
  })

  server.registerTool("nova_workspace_revert", {
    description: "Revert a workspace to a checkpoint after the user approved the preview. Pass the previewId from nova_workspace_preview_revert.",
    inputSchema: { previewId: z.string().min(1).max(200) },
  }, async ({ previewId }: { previewId: string }) => {
    const result = await desktopWorkspaces.agentRevert(deps.sessionId, previewId)
    return { content: [{ type: "text", text: JSON.stringify(result) }] }
  })

  // Write path goes through the same preview→apply guard as the desktop UI:
  // propose returns a diff the user must approve; apply only works while the
  // preview is unexpired and bound to this session.
  server.registerTool("nova_workspace_propose_patch", {
    description: "Propose workspace file changes and get a reviewable diff. Does NOT apply anything — show the diff to the user, then call nova_workspace_apply_patch only after they approve.",
    inputSchema: { changes: z.array(z.unknown()).min(1).max(8), workspaceId: z.string().max(128).optional() },
  }, async ({ changes, workspaceId }: { changes: unknown[]; workspaceId?: string }) => {
    const preview = await desktopWorkspaces.previewPatch({ sessionId: deps.sessionId, workspaceId, changes })
    return { content: [{ type: "text", text: JSON.stringify(preview).slice(0, MAX_READ_CHARS) }] }
  })

  server.registerTool("nova_workspace_apply_patch", {
    description: "Apply a previously proposed patch after the user approved it. Pass the previewId returned by nova_workspace_propose_patch.",
    inputSchema: { previewId: z.string().min(1).max(200) },
  }, async ({ previewId }: { previewId: string }) => {
    const result = await desktopWorkspaces.applyPatch(deps.sessionId, previewId)
    return { content: [{ type: "text", text: JSON.stringify(result).slice(0, MAX_READ_CHARS) }] }
  })

  // Publish path (commit/push/pr) — same preview→confirm guard as patches:
  // preview returns a diff/plan the user approves; publish executes it once.
  server.registerTool("nova_workspace_preview_publish", {
    description: "Preview publishing workspace changes (commit, push, or open a PR). Returns a previewId and diff for user review — does NOT publish. Call nova_workspace_publish only after the user approves.",
    inputSchema: {
      action: z.enum(["commit", "push", "pr"]),
      branch: z.string().min(1).max(200),
      remote: z.string().min(1).max(200),
      message: z.string().max(10_000),
      files: z.array(z.string().min(1).max(1_000)).max(4_000),
      baseBranch: z.string().max(200).optional(),
      title: z.string().max(1_000).optional(),
      body: z.string().max(20_000).optional(),
      workspaceId: z.string().max(128).optional(),
    },
  }, async (args: Record<string, unknown>) => {
    const preview = await desktopWorkspaces.previewPublish({ sessionId: deps.sessionId, ...args })
    return { content: [{ type: "text", text: JSON.stringify(preview).slice(0, MAX_READ_CHARS) }] }
  })

  server.registerTool("nova_workspace_publish", {
    description: "Execute a previously previewed publish after the user approved it. Pass the previewId returned by nova_workspace_preview_publish.",
    inputSchema: { previewId: z.string().min(1).max(200) },
  }, async ({ previewId }: { previewId: string }) => {
    const result = await desktopWorkspaces.publish(deps.sessionId, previewId)
    return { content: [{ type: "text", text: JSON.stringify(result).slice(0, MAX_READ_CHARS) }] }
  })

  return server
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > 4_000_000) { reject(new Error("Body too large")); req.destroy(); return }
      chunks.push(chunk)
    })
    req.on("end", () => {
      if (!chunks.length) return resolve(undefined)
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))) } catch { resolve(undefined) }
    })
    req.on("error", reject)
  })
}

export type NovaGateway = {
  url: string
  register(sessionId: string): { url: string; token: string }
  revoke(token: string): void
  close(): Promise<void>
}

export async function startNovaGateway(): Promise<NovaGateway> {
  await ensureSdk()
  const tokens = new Map<string, string>() // token -> sessionId
  let port = 0

  const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
    void (async () => {
      try {
        const match = /^\/mcp\/([A-Za-z0-9_-]{20,})$/.exec(req.url ?? "")
        const token = match?.[1]
        const sessionId = token ? tokens.get(token) : undefined
        if (!match || !sessionId) { res.writeHead(404).end(); return }
        if (req.method !== "POST") { res.writeHead(405).end(); return }
        const { StreamableHTTPServerTransport } = (await ensureSdk())
        // Stateless transport: one MCP server + transport per request.
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
        const mcp = await buildServer({ sessionId })
        res.on("close", () => { void transport.close(); void mcp.close() })
        await mcp.connect(transport)
        const body = await readBody(req)
        await transport.handleRequest(req, res, body)
      } catch {
        if (!res.headersSent) res.writeHead(500)
        res.end()
      }
    })()
  })
  server.requestTimeout = 30_000

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("Gateway failed to bind")
  port = address.port

  return {
    url: `http://127.0.0.1:${port}`,
    register(sessionId: string) {
      const token = randomBytes(24).toString("base64url")
      tokens.set(token, sessionId)
      return { url: `http://127.0.0.1:${port}/mcp/${token}`, token }
    },
    revoke(token: string) {
      tokens.delete(token)
    },
    async close() {
      tokens.clear()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
