import { z } from "zod"

export const desktopFeatureSchema = z.enum(["agents", "automations", "pulls", "connections", "activity", "usage", "billing"])
export type DesktopFeature = z.infer<typeof desktopFeatureSchema>
export const desktopWeeklyAutomationSchema = z.object({
  name: z.string().trim().min(1).max(160),
  instructions: z.string().trim().min(1).max(20_000),
  frequency: z.enum(["hourly", "daily", "weekly"]).optional(),
  day: z.number().int().min(0).max(6),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  timezone: z.string().min(1).max(100).refine((value) => { try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true } catch { return false } }),
}).strict()
export const desktopFeatureChangeSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  status: z.enum(["archived", "active", "paused"]),
}).strict()
export const desktopAgentInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500),
  instructions: z.string().trim().min(1).max(20_000),
  provider: z.literal("supercode"),
  model: z.enum(["deepseek-v4-flash", "kimi-k2-6", "minimax-m3"]),
}).strict()
export const desktopAgentEditSchema = desktopAgentInputSchema.pick({ name: true, description: true, instructions: true }).extend({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
}).strict()
export const desktopAutomationScheduleSchema = desktopWeeklyAutomationSchema.omit({ name: true, instructions: true }).extend({
  index: z.number().int().min(0).max(9),
}).strict()
export const desktopAutomationTriggerSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  text: z.string().trim().min(1).max(24_000),
  deliveryId: z.string().uuid(),
}).strict()
export const desktopAutomationEditSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  name: z.string().trim().min(1).max(160),
  instructions: z.string().trim().min(1).max(20_000),
  version: z.number().int().positive(),
  schedules: z.array(desktopAutomationScheduleSchema).max(10).refine((items) => new Set(items.map((item) => item.index)).size === items.length).optional(),
}).strict()
export const desktopFeatureItemSchema = z.object({
  id: z.string().max(256),
  title: z.string().max(500),
  description: z.string().max(20_000),
  status: z.string().max(128),
  canManage: z.boolean().default(false),
  detail: z.string().max(1000).optional(),
  instructions: z.string().max(20_000).optional(),
  version: z.number().int().positive().optional(),
  schedules: z.array(desktopAutomationScheduleSchema).max(10).optional(),
})
export const desktopFeatureResultSchema = z.object({
  state: z.enum(["ready", "sign-in-required", "unavailable"]),
  items: z.array(desktopFeatureItemSchema).max(1000),
  message: z.string().max(1000).optional(),
})
export type DesktopFeatureResult = z.infer<typeof desktopFeatureResultSchema>
