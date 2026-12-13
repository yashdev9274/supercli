import { inngest } from "@/inngest/client"
import { novaMaintenanceCronsEnabled, skipMaintenanceCron } from "@/inngest/cron-guard"
import { executeAgentTask } from "@/modules/nova/agents/background/worker"
import { reconcileAgentBackground } from "@/modules/nova/agents/background/maintenance"
import { reconcileAgentOutputs } from "@/modules/nova/agents/background/outputs"

export const processNovaAgentTask = inngest.createFunction({
  id: "nova-process-personal-agent-task", retries: 2,
  concurrency: [{ limit: 1, key: "event.data.runId" }, { limit: 10 }],
}, { event: "nova/agent-task.run" }, async ({ event, step }) => {
  const runId = event.data.runId as string | undefined
  if (!runId) return { ignored: true }
  const result = await step.run("execute-admitted-task", () => executeAgentTask(runId))
  await step.run("deliver-results", () => reconcileAgentOutputs())
  return result
})

export const maintainNovaAgentBackground = inngest.createFunction({
  id: "nova-maintain-personal-agent-background", retries: 2, concurrency: { limit: 1 },
}, { cron: "* * * * *" }, async ({ event, step }) => {
  if (!novaMaintenanceCronsEnabled()) return skipMaintenanceCron()
  return step.run("recover-dispatch-deliver", () => reconcileAgentBackground(new Date(event.ts ?? Date.now())))
})
