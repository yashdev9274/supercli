import { z } from "zod"
import { desktopUserAttachmentsSchema } from "./desktop-attachments"

export { DESKTOP_ATTACHMENT_LIMITS, DESKTOP_IMAGE_MEDIA_TYPES, desktopUserAttachmentSchema, desktopUserAttachmentsSchema, type DesktopUserAttachment } from "./desktop-attachments"

export const DESKTOP_PROTOCOL_VERSION = 1
export const DESKTOP_MODELS = ["deepseek-v4-flash", "kimi-k2-6", "kimi-k2-7-code", "kimi-k3", "minimax-m3", "glm-5.2", "glm-5.1", "mimo-v2.5", "hy3", "gemini-2.5-flash", "meta/llama-3.3-70b-instruct", "orcarouter/auto", "stealth/ox-alpha"] as const
export const DESKTOP_RUN_STATUSES = ["running", "stopping", "completed", "failed", "cancelled", "observation-stopped", "interrupted", "shutdown-unconfirmed", "awaiting-input"] as const
export type DesktopRunStatus = typeof DESKTOP_RUN_STATUSES[number]
export const desktopPreferencesSchema = z.object({
  version: z.literal(1),
  defaultModel: z.enum(DESKTOP_MODELS),
  chatFontSize: z.number().int().min(12).max(18),
  sendOnEnter: z.boolean(),
  reduceMotion: z.boolean(),
}).strict()
export type DesktopPreferences = z.infer<typeof desktopPreferencesSchema>
export const desktopPreferenceImportSchema = z.object({ version: z.literal(1), id: z.string().uuid(), before: desktopPreferencesSchema, after: desktopPreferencesSchema }).strict()
export const DEFAULT_DESKTOP_PREFERENCES: DesktopPreferences = { version: 1, defaultModel: "deepseek-v4-flash", chatFontSize: 13, sendOnEnter: false, reduceMotion: false }
export const desktopIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const bindingIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
export const desktopBindingSchema = z.object({
  workspaceId: bindingIdSchema,
  projectId: bindingIdSchema,
  sourceRef: z.string().max(512).refine((value) => value === "" || (
    !value.startsWith("/") && !value.startsWith("-") && !value.endsWith("/")
    && !/[\s\\~^:?*\[\x00-\x1f\x7f]/.test(value)
    && !value.includes("..") && !value.includes("@{") && !value.includes("//")
    && !value.split("/").some((part) => part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock"))
  )),
  baseSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})?$/),
  mode: z.enum(["current", "worktree"]),
}).strict().refine((value) => value.mode === "current" || (value.baseSha !== "" && value.sourceRef !== ""), {
  message: "A worktree requires a source ref and base commit",
})

export type DesktopBinding = z.infer<typeof desktopBindingSchema>
export const desktopBindingResultSchema = z.object({ binding: desktopBindingSchema.nullable() })
export const desktopBindRequestSchema = z.object({ binding: desktopBindingSchema }).strict()
export const desktopBindInputSchema = z.object({
  sessionId: desktopIdSchema,
  projectId: desktopIdSchema,
  mode: z.enum(["current", "worktree"]).default("current"),
  sourceRef: z.string().max(512).optional(),
  newBranch: z.string().min(1).max(200).optional(),
}).strict()
export const desktopFilePathSchema = z.string().min(1).max(512).refine((path) =>
  !path.startsWith("/") && !path.includes("\\") && !/[\x00-\x1f\x7f]/.test(path) &&
  !path.split("/").some((part) => ["", ".", "..", ".git"].includes(part.toLowerCase())),
)
export const desktopEditInputSchema = z.object({
  sessionId: desktopIdSchema,
  path: desktopFilePathSchema,
  content: z.string().max(32_000).refine((text) => !text.includes("\0") && new TextEncoder().encode(text).length <= 32_000),
}).strict()
export type DesktopEditPreview = { id: string; path: string; before: string; after: string; expiresAt: string }
export const desktopPublishInputSchema = z.object({
  sessionId: desktopIdSchema,
  action: z.enum(["commit", "push", "pr"]),
  branch: z.string().min(1).max(200),
  baseBranch: z.string().max(200),
  remote: z.string().min(1).max(200),
  message: z.string().max(10_000),
  files: z.array(desktopFilePathSchema).max(4000),
  title: z.string().max(1000).optional(),
  body: z.string().max(20_000).optional(),
}).strict()
export type DesktopProject = { id: string; name: string; path: string; isGit: boolean }
export type DesktopWorkspace = DesktopBinding & { threadId: string; path: string; branch: string | null }

export const desktopWorktreeContextSchema = z.object({
  sourceRef: z.string().max(512),
  baseSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})?$/),
  paths: z.array(z.string().min(1).max(512).refine((path) =>
    !path.startsWith("/") && !path.includes("\\") && !path.includes("\0") &&
    !path.split("/").some((part) => ["", ".", "..", ".git"].includes(part.toLowerCase())),
  )).max(4000),
}).strict()

// A smaller subset of Nova's attachment contract for the native project bridge.
export const desktopSourceSchema = z.object({
  id: desktopIdSchema,
  kind: z.literal("text"),
  name: z.string().min(1).max(200),
  mediaType: z.literal("text/plain"),
  size: z.number().int().nonnegative().max(32_000),
  text: z.string().min(1).max(32_000),
}).strict().refine((file) => file.text.trim().length > 0 && new TextEncoder().encode(file.text).length === file.size, {
  message: "Source size must match its UTF-8 contents",
})

export const desktopTurnSchema = z.object({
  content: z.string().trim().min(1).max(20_000),
  clientMessageId: desktopIdSchema,
  model: z.string().min(1).max(128),
  provider: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/).default("supercode"),
  effort: z.string().min(1).max(32).optional(),
  mode: z.enum(["chat", "plan", "agent"]).default("chat"),
  localWorktree: desktopWorktreeContextSchema.optional(),
  localAttachments: z.array(desktopSourceSchema).max(8).optional(),
  userAttachments: desktopUserAttachmentsSchema.optional(),
}).strict().refine((input) => !input.localAttachments?.length || Boolean(input.localWorktree), {
  message: "Project sources require a workspace binding",
})

export type DesktopSource = z.infer<typeof desktopSourceSchema>
