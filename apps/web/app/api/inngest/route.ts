import { serve } from "inngest/next"
import { processNovaAgentMemory, maintainNovaAgentMemory, eraseNovaAgentMemory } from "@/inngest/functions/agent-memory"
import { processNovaAgentTask, maintainNovaAgentBackground } from "@/inngest/functions/agent-background"
import { processEveCanary, reconcileEveCanary } from "@/inngest/functions/eve"
import { processNovaAgentRoutine, scheduleNovaAgentRoutines } from "@/inngest/functions/routines"
import { reconcileNovaSandboxes } from "@/inngest/functions/sandbox"
import { processNovaAutomation, scheduleNovaAutomations } from "@/inngest/functions/automations"
import { inngest } from "../../../inngest/client"
import { indexRepo } from "@/inngest/functions"
import { generateReview } from "@/inngest/functions/ai-review"
import {
  deliverNovaActivity,
  expireNovaApprovals,
  processNovaApprovalDecision,
  processNovaInboundEvent,
  processNovaRun,
  reconcileNovaActivityDelivery,
  reconcileNovaApprovalContinuations,
  reconcileNovaRuns,
} from "@/inngest/functions/nova"
import {
  aggregateNovaFeedbackDaily,
  promoteNovaFeedback,
} from "@/inngest/functions/feedback"

// Allow long-running index batches on platforms that honor maxDuration
export const maxDuration = 600

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    processNovaAgentMemory,
    eraseNovaAgentMemory,
    maintainNovaAgentMemory,
    processNovaAgentTask,
    maintainNovaAgentBackground,
    processEveCanary,
    reconcileEveCanary,
    indexRepo,
    generateReview,
    reconcileNovaSandboxes,
    processNovaAutomation,
    scheduleNovaAutomations,
    processNovaAgentRoutine,
    scheduleNovaAgentRoutines,
    processNovaInboundEvent,
    processNovaRun,
    processNovaApprovalDecision,
    reconcileNovaRuns,
    reconcileNovaApprovalContinuations,
    reconcileNovaActivityDelivery,
    deliverNovaActivity,
    expireNovaApprovals,
    promoteNovaFeedback,
    aggregateNovaFeedbackDaily,
  ],
})
