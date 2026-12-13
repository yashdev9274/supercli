import { inngest } from "@/inngest/client"
import { novaMaintenanceCronsEnabled, skipMaintenanceCron } from "@/inngest/cron-guard"
import { processMemoryJob, reconcileMemoryJobs } from "@/modules/nova/agent-memory/jobs"
import { eraseAgentMemoryNamespace } from "@/modules/nova/agent-memory/namespace-deletion"

export const eraseNovaAgentMemory = inngest.createFunction({ id: "nova-erase-agent-memory", retries: 2, concurrency: [{ limit: 1, key: "event.data.namespace" }, { limit: 10 }] }, { event: "nova/agent-memory.erase" }, async ({ event, step }) => {
  const namespace = event.data.namespace as string | undefined
  if (!namespace) return { ignored: true }
  return step.run("erase-deleted-agent-history", () => eraseAgentMemoryNamespace(namespace))
})

export const processNovaAgentMemory = inngest.createFunction({ id: "nova-process-agent-memory", retries: 2, concurrency: [{ limit: 1, key: "event.data.jobId" }, { limit: 10 }] }, { event: "nova/agent-memory.index" }, async ({ event, step }) => {
  const jobId = event.data.jobId as string | undefined
  if (!jobId) return { ignored: true }
  return step.run("index-history-job", () => processMemoryJob(jobId))
})
export const maintainNovaAgentMemory = inngest.createFunction({ id: "nova-maintain-agent-memory", retries: 2, concurrency: { limit: 1 } }, { cron: "* * * * *" }, async ({ event, step }) => {
  if (!novaMaintenanceCronsEnabled()) return skipMaintenanceCron()
  return step.run("recover-index-jobs", () => reconcileMemoryJobs(new Date(event.ts ?? Date.now())))
})
