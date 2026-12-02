import { z } from "zod"

export const DESKTOP_ATTACHMENT_LIMITS = { count: 16, fileBytes: 2 * 1024 * 1024, totalBytes: 5 * 1024 * 1024, textCharacters: 120_000 } as const
export const DESKTOP_IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "image/avif", "image/tiff", "image/heic", "image/heif"] as const

const metadata = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: z.string().trim().min(1).max(200).refine((name) => !/[\\/\x00-\x1f\x7f]/.test(name)),
  size: z.number().int().min(1).max(DESKTOP_ATTACHMENT_LIMITS.fileBytes),
}

export const desktopUserAttachmentSchema = z.discriminatedUnion("kind", [
  z.object({
    ...metadata,
    kind: z.literal("text"),
    mediaType: z.literal("text/plain"),
    text: z.string().min(1).max(DESKTOP_ATTACHMENT_LIMITS.textCharacters).refine((text) => Boolean(text.trim()) && !text.includes("\0")),
  }).strict(),
  z.object({
    ...metadata,
    kind: z.literal("image"),
    mediaType: z.enum(DESKTOP_IMAGE_MEDIA_TYPES),
    dataBase64: z.string().min(4).max(4 * Math.ceil(DESKTOP_ATTACHMENT_LIMITS.fileBytes / 3)).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  }).strict(),
]).superRefine((file, context) => {
  const bytes = file.kind === "text" ? new TextEncoder().encode(file.text).length : file.dataBase64.length / 4 * 3 - (file.dataBase64.endsWith("==") ? 2 : file.dataBase64.endsWith("=") ? 1 : 0)
  if (bytes !== file.size) context.addIssue({ code: "custom", message: "Attachment size must match its contents" })
})

export const desktopUserAttachmentsSchema = z.array(desktopUserAttachmentSchema).max(DESKTOP_ATTACHMENT_LIMITS.count).superRefine((files, context) => {
  if (files.reduce((total, file) => total + file.size, 0) > DESKTOP_ATTACHMENT_LIMITS.totalBytes) context.addIssue({ code: "custom", message: "Attachments exceed 5 MiB total" })
  if (new Set(files.map((file) => file.id)).size !== files.length) context.addIssue({ code: "custom", message: "Attachment IDs must be unique" })
})

export type DesktopUserAttachment = z.infer<typeof desktopUserAttachmentSchema>
