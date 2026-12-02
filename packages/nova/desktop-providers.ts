import { z } from "zod"

export const desktopProviderIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const desktopProviderSelectionSchema = z.object({
  provider: desktopProviderIdSchema.default("supercode"),
  model: z.string().min(1).max(200).optional(),
  effort: z.string().min(1).max(32).optional(),
}).strict()
export const desktopProviderModelSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  efforts: z.array(z.string().min(1).max(32)).max(16),
  defaultEffort: z.string().max(32).nullable(),
})
export const desktopProviderCatalogSchema = z.object({
  state: z.enum(["ready", "sign-in-required", "unavailable"]),
  providers: z.array(z.object({ id: desktopProviderIdSchema, label: z.string().min(1).max(200) })).max(100),
  provider: desktopProviderIdSchema.nullable(),
  models: z.array(desktopProviderModelSchema).max(500),
  message: z.string().max(500).optional(),
})
export type DesktopProviderSelection = z.infer<typeof desktopProviderSelectionSchema>
export type DesktopProviderCatalog = z.infer<typeof desktopProviderCatalogSchema>
export type DesktopProviderModel = z.infer<typeof desktopProviderModelSchema>
