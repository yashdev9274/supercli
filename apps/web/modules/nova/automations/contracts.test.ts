import { describe, expect, test } from "bun:test"

import { automationInputSchema, latestScheduleSlot, matchesTrigger, scheduleSlot, type AutomationTrigger } from "./contracts"

const base = {
  name: "Agent automation",
  instructions: "Investigate the event",
  model: "openai/gpt-4o",
  provider: "concentrateai",
  triggers: [{ type: "webhook" }],
  runAsMembershipId: "membership-1",
}

describe("automation agent integration", () => {
  test("accepts an optional agent selection", () => {
    expect(automationInputSchema.parse({ ...base, agentId: "agent-1" }).agentId).toBe("agent-1")
    expect(automationInputSchema.parse(base).agentId).toBe("")
  })

  test("keeps trigger matching independent of the selected agent", () => {
    const trigger = { type: "webhook" as const }
    expect(matchesTrigger(trigger, { organizationId: "org", deliveryId: "delivery", type: "webhook", text: "event", actor: "", bot: false, channel: "", repository: "", team: "", action: "", branch: "", conclusion: "", reviewState: "" })).toBe(true)
  })
})

describe("trigger matching", () => {
  test("github pull request triggers match action, branch and actor filters", () => {
    const trigger = { type: "github.pull_request" as const, repository: "", actor: "", branch: "main", actions: ["opened" as const] }
    const event = { organizationId: "org", deliveryId: "d", type: "github.pull_request" as const, text: "{}", actor: "octo", bot: false, channel: "", repository: "org/repo", team: "", action: "opened", branch: "main", conclusion: "", reviewState: "" }
    expect(matchesTrigger(trigger, event)).toBe(true)
    expect(matchesTrigger(trigger, { ...event, action: "closed" })).toBe(false)
    expect(matchesTrigger(trigger, { ...event, branch: "dev" })).toBe(false)
    expect(matchesTrigger({ ...trigger, actor: "hubot" }, event)).toBe(false)
  })

  test("slack text filter matches case-insensitively inside the event payload", () => {
    const trigger = { type: "slack.message" as const, channel: "", actor: "", textIncludes: "OUTAGE", humansOnly: true }
    const event = { organizationId: "org", deliveryId: "d", type: "slack.message" as const, text: "{\"text\":\"prod outage on checkout\"}", actor: "u1", bot: false, channel: "C1", repository: "", team: "", action: "", branch: "", conclusion: "", reviewState: "" }
    expect(matchesTrigger(trigger, event)).toBe(true)
    expect(matchesTrigger(trigger, { ...event, text: "{\"text\":\"all good\"}" })).toBe(false)
  })

  test("legacy linear issue triggers only match create actions", () => {
    const trigger = { type: "linear.issue" as const, team: "", actions: ["create" as const] }
    const event = { organizationId: "org", deliveryId: "d", type: "linear.issue" as const, text: "{}", actor: "u1", bot: false, channel: "", repository: "", team: "T1", action: "update", branch: "", conclusion: "", reviewState: "" }
    expect(matchesTrigger(trigger, event)).toBe(false)
    expect(matchesTrigger(trigger, { ...event, action: "create" })).toBe(true)
  })
})

type Schedule = Extract<AutomationTrigger, { type: "schedule" }>
const schedule = (overrides: Partial<Schedule> = {}): Schedule => ({ type: "schedule", frequency: "weekly", day: 1, hour: 9, minute: 7, timezone: "UTC", ...overrides })

describe("schedule triggers", () => {
  test("legacy triggers without frequency default to weekly", () => {
    const parsed = automationInputSchema.shape.triggers.parse([{ type: "schedule", day: 1, hour: 9, minute: 0, timezone: "UTC" }])
    expect(parsed[0]).toMatchObject({ frequency: "weekly" })
  })

  test("weekly slots match only on the configured weekday and time", () => {
    // 2026-12-07 is a Monday
    expect(scheduleSlot(schedule(), new Date("2026-12-07T09:07:30Z"))).toBe("2026-12-07:09:07:UTC")
    expect(scheduleSlot(schedule(), new Date("2026-12-07T09:08:00Z"))).toBeNull()
    expect(scheduleSlot(schedule(), new Date("2026-12-08T09:07:00Z"))).toBeNull()
  })

  test("daily and hourly frequencies ignore the unused fields", () => {
    expect(scheduleSlot(schedule({ frequency: "daily", day: 5 }), new Date("2026-12-08T09:07:00Z"))).toBe("2026-12-08:09:07:UTC")
    expect(scheduleSlot(schedule({ frequency: "hourly", hour: 3 }), new Date("2026-12-08T14:07:00Z"))).toBe("2026-12-08:14:07:UTC")
    expect(scheduleSlot(schedule({ frequency: "hourly", hour: 3 }), new Date("2026-12-08T14:08:00Z"))).toBeNull()
  })

  test("schedules honor the trigger timezone", () => {
    const trigger = schedule({ timezone: "America/New_York" })
    // Monday 09:07 in New York is 14:07 UTC (EST, UTC-5)
    expect(scheduleSlot(trigger, new Date("2026-12-07T14:07:00Z"))).toBe("2026-12-07:09:07:America/New_York")
    expect(scheduleSlot(trigger, new Date("2026-12-07T09:07:00Z"))).toBeNull()
  })

  test("latestScheduleSlot finds the most recent slot for missed-run merging", () => {
    const weekly = schedule()
    const missed = latestScheduleSlot(weekly, new Date("2026-12-07T11:30:00Z"))
    expect(missed.slot).toBe("2026-12-07:09:07:UTC")
    expect(missed.startMs).toBe(Date.UTC(2026, 11, 7, 9, 7))
    // Before this week's slot, the latest is the previous Monday
    const previous = latestScheduleSlot(weekly, new Date("2026-12-07T09:06:00Z"))
    expect(previous.slot).toBe("2026-11-30:09:07:UTC")
    const hourly = schedule({ frequency: "hourly", minute: 7 })
    expect(latestScheduleSlot(hourly, new Date("2026-12-07T10:42:00Z")).slot).toBe("2026-12-07:10:07:UTC")
    expect(latestScheduleSlot(hourly, new Date("2026-12-07T10:05:00Z")).slot).toBe("2026-12-07:09:07:UTC")
  })

  test("latestScheduleSlot resolves slot start across DST offsets", () => {
    const trigger = schedule({ frequency: "daily", hour: 9, minute: 0, timezone: "America/New_York" })
    // 2026-03-09 is US spring-forward; 09:00 EST->EDT is 13:00 UTC that day
    const slot = latestScheduleSlot(trigger, new Date("2026-03-09T14:00:00Z"))
    expect(slot.slot).toBe("2026-03-09:09:00:America/New_York")
    expect(slot.startMs).toBe(Date.UTC(2026, 2, 9, 13, 0))
  })
})
