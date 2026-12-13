import { z } from "zod"
import { localAttachmentsSchema } from "../attachments/contracts"
import { codexEffortSchema } from "../codex/models"
import { referencesInputSchema } from "../references/contracts"
import { machineSizeSchema } from "../sandbox/machine-sizes"
import { worktreeContextSchema } from "../local-projects/worktree-context"

export const turnSchema = z.object({
  content: z.string().trim().min(1).max(20_000),
  deliveryRunId: z.string().min(1).max(128).optional(),
  resumeRunId: z.string().min(1).max(128).optional(),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
  model: z.string().trim().min(1).max(128).optional(),
  provider: z.string().trim().min(1).max(64).optional(),
  effort: codexEffortSchema.optional(),
  machineSize: machineSizeSchema.optional().default("default"),
  mode: z.enum(["agent", "plan", "chat"]).optional(),
  references: referencesInputSchema,
  localAttachments: localAttachmentsSchema,
  localWorktree: worktreeContextSchema.optional(),
  computerUse: z.boolean().optional(),
  computerDeviceId: z.string().min(1).max(128).optional(),
})
