import { z } from "zod"

import { ALL_MODELS } from "@/modules/nova-web/models"
import { machineSizeSchema } from "@/modules/nova/sandbox/machine-sizes"

const filterId = z.string().trim().max(200).default("")
const timezoneSchema = z.string().max(100).refine((value) => {
  try { new Intl.DateTimeFormat("en-US", { timeZone: value }); return true } catch { return false }
}, "Choose a valid timezone")

export const triggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("slack.message"), channel: filterId, actor: filterId, textIncludes: filterId, humansOnly: z.boolean().default(true) }),
  z.object({ type: z.literal("github.check"), repository: filterId, conclusions: z.array(z.enum(["failure", "timed_out", "action_required", "success", "cancelled", "neutral", "skipped", "stale"])).min(1).max(8) }),
  z.object({ type: z.literal("github.review"), repository: filterId, actor: filterId, states: z.array(z.enum(["changes_requested", "commented", "approved"])).min(1).max(3) }),
  z.object({ type: z.literal("github.pull_request"), repository: filterId, actor: filterId, branch: filterId, actions: z.array(z.enum(["opened", "reopened", "synchronize", "closed"])).min(1).max(4) }),
  z.object({ type: z.literal("github.comment"), repository: filterId, actor: filterId }),
  z.object({ type: z.literal("linear.issue"), team: filterId, actions: z.array(z.enum(["create", "update"])).min(1).max(2).default(["create"]) }),
  z.object({ type: z.literal("linear.comment"), team: filterId }),
  z.object({ type: z.literal("schedule"), frequency: z.enum(["hourly", "daily", "weekly"]).default("weekly"), day: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59), timezone: timezoneSchema }),
  z.object({ type: z.literal("webhook") }),
])
export type AutomationTrigger = z.infer<typeof triggerSchema>
export type TriggerType = AutomationTrigger["type"]

export const automationInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(160),
  instructions: z.string().trim().min(1, "Instructions are required").max(20_000),
  onlyRunWhen: z.string().trim().max(4_000).default(""),
  model: z.string().max(200),
  provider: z.string().max(100),
  agentId: z.string().trim().max(64).optional().default(""),
  effort: z.enum(["low", "medium", "high", "xhigh"]).default("medium"),
  triggers: z.array(triggerSchema).min(1, "Add at least one trigger").max(20),
  repositoryIds: z.array(z.string().min(1).max(64)).max(10).default([]),
  runAsMembershipId: z.string().min(1).max(64),
  maxRunsPerDay: z.number().int().min(1).max(100).default(10),
  cooldownMinutes: z.number().int().min(0).max(1440).default(5),
  executionMode: z.enum(["plan", "agent"]).default("plan"),
  threadMode: z.enum(["fresh", "standing"]).default("fresh"),
  runTimeoutSeconds: z.number().int().min(60).max(3600).default(300),
  replyInSlackThread: z.boolean().default(false),
  machineSize: machineSizeSchema.default("default"),
  status: z.enum(["active", "paused"]).default("active"),
  postAsRunAs: z.literal(false).default(false),
}).refine((value) => ALL_MODELS.some((model) => model.id === value.model && model.provider === value.provider), {
  message: "Select a supported model and provider", path: ["model"],
})
export type AutomationInput = z.infer<typeof automationInputSchema>

export const automationEventSchema = z.object({
  organizationId: z.string().min(1),
  deliveryId: z.string().min(1).max(300),
  type: z.enum(["slack.message", "github.check", "github.review", "github.pull_request", "github.comment", "linear.issue", "linear.comment", "schedule", "webhook", "manual"]),
  installationId: z.string().optional(),
  actor: z.string().max(200).default(""),
  bot: z.boolean().default(false),
  channel: z.string().max(200).default(""),
  repository: z.string().max(200).default(""),
  team: z.string().max(200).default(""),
  action: z.string().max(50).default(""),
  branch: z.string().max(200).default(""),
  conclusion: z.string().max(100).default(""),
  reviewState: z.string().max(100).default(""),
  text: z.string().max(24_000),
  // Manual "run now" may execute a paused automation once; provider events never set this.
  manualOverride: z.boolean().optional(),
})
export type AutomationEvent = z.infer<typeof automationEventSchema>

export function matchesTrigger(trigger: AutomationTrigger, event: AutomationEvent): boolean {
  if (trigger.type !== event.type) return false
  switch (trigger.type) {
    case "slack.message": return (!trigger.channel || trigger.channel === event.channel) && (!trigger.actor || trigger.actor === event.actor) && (!trigger.textIncludes || event.text.toLowerCase().includes(trigger.textIncludes.toLowerCase())) && (!trigger.humansOnly || !event.bot)
    case "github.check": return (!trigger.repository || trigger.repository === event.repository) && trigger.conclusions.some((value) => value === event.conclusion)
    case "github.review": return !event.bot && (!trigger.repository || trigger.repository === event.repository) && (!trigger.actor || trigger.actor === event.actor) && trigger.states.some((value) => value === event.reviewState)
    case "github.pull_request": return !event.bot && (!trigger.repository || trigger.repository === event.repository) && (!trigger.actor || trigger.actor === event.actor) && (!trigger.branch || trigger.branch === event.branch) && trigger.actions.includes(event.action as "opened" | "reopened" | "synchronize" | "closed")
    case "github.comment": return !event.bot && (!trigger.repository || trigger.repository === event.repository) && (!trigger.actor || trigger.actor === event.actor)
    case "linear.issue": return !event.bot && (!trigger.team || trigger.team === event.team) && trigger.actions.includes((event.action || "create") as "create" | "update")
    case "linear.comment": return !event.bot && (!trigger.team || trigger.team === event.team)
    case "schedule": return true
    case "webhook": return true
  }
}

export function canManageAutomation(member: { id: string; role: string }, creatorMembershipId: string): boolean {
  return member.id === creatorMembershipId || member.role === "owner" || member.role === "admin"
}

type ScheduleTrigger = Extract<AutomationTrigger, { type: "schedule" }>
type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; weekday: number }

function localParts(now: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return {
    year: Number(values.year), month: Number(values.month), day: Number(values.day),
    hour: Number(values.hour), minute: Number(values.minute),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(values.weekday),
  }
}

function slotKey(parts: Pick<LocalParts, "year" | "month" | "day" | "hour" | "minute">, timeZone: string): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}:${pad(parts.hour)}:${pad(parts.minute)}:${timeZone}`
}

function scheduleMatches(trigger: ScheduleTrigger, parts: LocalParts): boolean {
  if (parts.minute !== trigger.minute) return false
  if (trigger.frequency === "hourly") return true
  if (parts.hour !== trigger.hour) return false
  return trigger.frequency === "daily" || parts.weekday === trigger.day
}

export function scheduleSlot(trigger: ScheduleTrigger, now: Date): string | null {
  const parts = localParts(now, trigger.timezone)
  // Local wall-clock key also prevents double dispatch during a repeated DST hour.
  return scheduleMatches(trigger, parts) ? slotKey(parts, trigger.timezone) : null
}

// Convert naive local wall-clock fields to an epoch instant in the trigger timezone.
function zonedTimeToUtc(fields: Pick<LocalParts, "year" | "month" | "day" | "hour" | "minute">, timeZone: string): number {
  const naive = Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute)
  let utc = naive
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = localParts(new Date(utc), timeZone)
    const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
    const next = utc + naive - wallAsUtc
    if (next === utc) return utc
    utc = next
  }
  return utc
}

// Most recent scheduled slot at or before `now`, used to merge missed runs into one.
export function latestScheduleSlot(trigger: ScheduleTrigger, now: Date): { slot: string; startMs: number } {
  const parts = localParts(now, trigger.timezone)
  const naiveNow = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
  let base: number
  if (trigger.frequency === "hourly") {
    base = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, trigger.minute)
    if (base > naiveNow) base -= 3_600_000
  } else if (trigger.frequency === "daily") {
    base = Date.UTC(parts.year, parts.month - 1, parts.day, trigger.hour, trigger.minute)
    if (base > naiveNow) base -= 86_400_000
  } else {
    const daysSince = (parts.weekday - trigger.day + 7) % 7
    base = Date.UTC(parts.year, parts.month - 1, parts.day - daysSince, trigger.hour, trigger.minute)
    if (base > naiveNow) base -= 7 * 86_400_000
  }
  const date = new Date(base)
  const fields = { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), hour: date.getUTCHours(), minute: date.getUTCMinutes() }
  return { slot: slotKey(fields, trigger.timezone), startMs: zonedTimeToUtc(fields, trigger.timezone) }
}

export function limitReason(input: { count: number; maxRunsPerDay: number; lastRunAt: Date | null; cooldownMinutes: number; now: Date }): string | null {
  if (input.count >= input.maxRunsPerDay) return "Daily run limit reached"
  if (input.lastRunAt && input.now.getTime() - input.lastRunAt.getTime() < input.cooldownMinutes * 60_000) return "Cooldown is active"
  return null
}

export type AutomationDto = AutomationInput & {
  id: string
  creatorMembershipId: string
  creatorName: string
  runAsName: string
  canManage: boolean
  createdAt: string
  updatedAt: string
  lastRunAt: string | null
  runs: Array<{ id: string; status: string; reason: string | null; agentSessionId: string | null; createdAt: string; completedAt: string | null; type: string }>
}
export type AutomationContext = {
  organizationName: string
  membershipId: string
  members: Array<{ id: string; name: string }>
  repositories: Array<{ id: string; fullName: string }>
  agents: Array<{ id: string; name: string }>
  connections: Array<{ provider: string; connected: boolean }>
}

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  "slack.message": "Any message", "github.check": "Check completed", "github.review": "Review submitted", "github.pull_request": "Pull request activity", "github.comment": "Comment posted", "linear.issue": "Issue activity", "linear.comment": "Comment posted", schedule: "On a schedule", webhook: "Webhook received",
}

export function defaultTrigger(type: TriggerType): AutomationTrigger {
  switch (type) {
    case "slack.message": return { type, channel: "", actor: "", textIncludes: "", humansOnly: true }
    case "github.check": return { type, repository: "", conclusions: ["failure", "timed_out", "action_required"] }
    case "github.review": return { type, repository: "", actor: "", states: ["changes_requested"] }
    case "github.pull_request": return { type, repository: "", actor: "", branch: "", actions: ["opened", "closed"] }
    case "github.comment": return { type, repository: "", actor: "" }
    case "linear.issue": return { type, team: "", actions: ["create"] }
    case "linear.comment": return { type, team: "" }
    case "schedule": return { type, frequency: "weekly", day: 1, hour: 9, minute: 0, timezone: "UTC" }
    case "webhook": return { type }
  }
}
