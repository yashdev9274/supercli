import type { Prisma } from "@super/db"
import type { z } from "zod"
import { inngest } from "@/inngest/client"
import { agentTurnFor } from "../../providers/agent-turn"
import { resolveHarnessSelection } from "../../../nova-web/models"
import { resolveNovaReferences } from "../../references/service"
import { postSessionMessage } from "../../sessions/service"
import { turnSchema } from "../../sessions/turn-contract"
import { agentRuntimeIssue } from "../runtime-contract"
import { backgroundAgentsEnabled, backgroundHostIssue } from "./policy"

export async function publishAgentTask(runId: string): Promise<void> {
  try { await inngest.send({ name: "nova/agent-task.run", data: { runId } }) }
  catch { console.warn("[nova/agent-task] Dispatch deferred to maintenance", { runId }) }
}

export async function admitBackgroundTurn(userId: string, sessionId: string, agent: { executionHost: unknown; capabilities: unknown } | null, input: z.infer<typeof turnSchema>) {
  if (!backgroundAgentsEnabled() || !agent || backgroundHostIssue(agent, input)) return null
  if (input.provider && input.provider !== "supercode" && !input.model) throw new Error("Select a model for this agent before starting background work")
  const selection = input.provider && input.model ? { provider: input.provider, model: input.model } : resolveHarnessSelection(input.model, input.provider)
  // Native sessions and desktop actions retain their interactive contract.
  if (selection.provider === "local" || agentTurnFor(selection.provider)) return null
  const issue = agentRuntimeIssue(agent, selection.provider)
  if (issue) throw new Error(issue)
  if (input.resumeRunId || input.deliveryRunId) {
    const runId = input.resumeRunId ?? input.deliveryRunId!
    await publishAgentTask(runId)
    return [{ type: "finish", reason: "queued", runId }]
  }
  const references = await resolveNovaReferences(userId, input.references)
  const posted = await postSessionMessage({
    userId, sessionId, content: input.content, clientMessageId: input.clientMessageId,
    references: references.references, localAttachments: input.localAttachments,
    deferExecution: true,
    deliveryRequest: JSON.parse(JSON.stringify({ ...input, ...selection })) as Prisma.InputJsonObject,
  })
  if (!posted) throw new Error("Agent conversation unavailable")
  await publishAgentTask(posted.runId)
  return [
    { type: "user_message", message: posted.message, runId: posted.runId, latestSequence: posted.latestSequence },
    { type: "status", phase: "queued", message: "Task saved. Nova will run it in the background; results appear on this agent.", runId: posted.runId },
    { type: "finish", reason: posted.replayed ? "replayed" : "queued", runId: posted.runId, latestSequence: posted.latestSequence },
  ]
}
