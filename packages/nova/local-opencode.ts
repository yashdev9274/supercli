import { z } from "zod"

export const localOpenCodeCatalogSchema = z.object({
  models: z.array(z.object({ id: z.string().min(1).max(256), label: z.string().max(256), free: z.boolean(), provider: z.string().max(128) })).max(5000),
  subscription: z.enum(["active", "not-covered", "unavailable"]),
  plan: z.string().max(100).nullable(),
  message: z.string().max(500),
})
export type LocalOpenCodeCatalog = z.infer<typeof localOpenCodeCatalogSchema>
