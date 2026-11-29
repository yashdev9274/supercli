import { createHash, randomUUID } from "node:crypto"
import { z } from "zod"

import { desktopAuth } from "./desktop-auth"
import { desktopTurns } from "./desktop-turns"
import { desktopWorkspaces } from "./desktop-workspaces"

const inputSchema = z.object({ sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/), content: z.string().trim().min(1).max(20_000), model: z.string().min(1).max(128) }).strict()
export function createLocalTaskApprovals(dependencies: {
  token: typeof desktopAuth.token
  workspace: typeof desktopWorkspaces.access
  start: typeof desktopTurns.start
}) {
  const previews = new Map<string, { owner: string; input: z.infer<typeof inputSchema>; expiresAt: number }>()
  async function owner() {
    const token = (await dependencies.token())?.access_token
    if (!token) throw new Error("Sign in before starting local tasks")
    return createHash("sha256").update(token).digest("hex")
  }
  return {
    async preview(value: unknown) {
      const input = inputSchema.parse(value)
      const identity = await owner()
      const workspace = await dependencies.workspace(input.sessionId)
      for (const [id, preview] of previews) if (preview.expiresAt <= Date.now()) previews.delete(id)
      if (previews.size >= 10) throw new Error("Too many pending local tasks")
      const id = randomUUID()
      previews.set(id, { owner: identity, input, expiresAt: Date.now() + 300_000 })
      return { id, path: workspace.path, model: input.model, content: input.content }
    },
    // This method is native-only and deliberately absent from the GraphQL schema.
    async start(value: unknown) {
      const { previewId } = z.object({ previewId: z.string().uuid() }).strict().parse(value)
      const identity = await owner()
      const preview = previews.get(previewId)
      previews.delete(previewId)
      if (!preview || preview.owner !== identity || preview.expiresAt <= Date.now()) throw new Error("Local task preview expired or account changed")
      await dependencies.workspace(preview.input.sessionId)
      return dependencies.start({ ...preview.input, execution: "local-codex" })
    },
  }
}
export const desktopLocalApprovals = createLocalTaskApprovals({ token: desktopAuth.token, workspace: desktopWorkspaces.access, start: desktopTurns.start })
