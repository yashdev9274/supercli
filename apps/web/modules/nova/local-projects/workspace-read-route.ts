import prisma from "@super/db"
import { z } from "zod"
import { authorizeHarnessRun } from "../harness/durable-store"
import { getLocalWorktreeBinding } from "./worktree-binding"
import { WORKSPACE_READ_CAPABILITY } from "./workspace-tools"

const resultSchema = z.union([
  z.object({ paths: z.array(z.string().max(512)).max(200), totalPaths: z.number().int().nonnegative(), nextOffset: z.number().int().nonnegative().nullable() }).strict(),
  z.object({ path: z.string().max(512), content: z.string().max(16_000), startLine: z.number().int().positive(), totalLines: z.number().int().nonnegative(), nextLine: z.number().int().positive().nullable() }).strict(),
  z.object({ successful: z.literal(false), error: z.string().max(1000) }).strict(),
])
const replySchema = z.object({ runId: z.string().min(1).max(128), id: z.string().min(1).max(128), result: resultSchema }).strict()

export async function workspaceReadRoute(request: Request, sessionId: string, userId: string) {
  try {
    const input = request.method === "POST" ? replySchema.parse(await request.json()) : null
    const runId = input?.runId ?? new URL(request.url).searchParams.get("runId") ?? ""
    await authorizeHarnessRun(userId, sessionId, runId)
    let binding: { workspaceId: string } | null = await getLocalWorktreeBinding(userId, sessionId)
    if (!binding) {
      const session = await prisma.agentSession.findUnique({ where: { id: sessionId }, select: { localProject: { select: { id: true, status: true, repositoryFullName: true } } } })
      const project = session?.localProject
      if (project?.status === "active" && !project.repositoryFullName) binding = { workspaceId: `project:${project.id}` }
    }
    if (!binding) throw new Error("No bound workspace")
    const where = { runId, capability: WORKSPACE_READ_CAPABILITY, status: "executing", arguments: { path: ["workspaceId"], equals: binding.workspaceId } }
    if (input) {
      const row = await prisma.toolInvocation.findFirst({ where: { ...where, id: input.id } })
      if (!row) throw new Error("Request expired")
      const args = row.arguments as { path?: string }
      if (("paths" in input.result && row.toolName !== "list_files") || ("content" in input.result && (row.toolName !== "read_file" || input.result.path !== args.path))) throw new Error("Reply does not match request")
      const updated = await prisma.toolInvocation.updateMany({ where: { ...where, id: input.id }, data: { status: "completed", result: input.result, completedAt: new Date() } })
      if (updated.count !== 1) throw new Error("Request expired")
      return Response.json({ ok: true })
    }
    const requests = await prisma.toolInvocation.findMany({ where, select: { id: true, toolName: true, arguments: true }, take: 8, orderBy: { createdAt: "asc" } })
    return Response.json({ requests }, { headers: { "Cache-Control": "no-store" } })
  } catch { return Response.json({ error: "Workspace read unavailable" }, { status: 409 }) }
}
