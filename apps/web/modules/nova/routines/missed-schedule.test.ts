import { expect, test } from "bun:test"
import { routineInputSchema } from "./contracts"
import { latestRoutineSlot } from "./missed-schedule"

const input = (extra = {}) => routineInputSchema.parse({ name: "Brief", instructions: "Research", hour: 9, minute: 0, timezone: "UTC", ...extra })
const date = (value: string) => new Date(value)

test("skip tolerates cron jitter but never replays an outage backlog", () => {
  expect(latestRoutineSlot(input(), date("2026-12-01T00:00Z"), date("2026-12-13T09:03Z"))).toBe("2026-12-13:09:00:UTC")
  expect(latestRoutineSlot(input(), date("2026-12-01T00:00Z"), date("2026-12-13T10:00Z"))).toBeNull()
})
test("run once chooses only the latest due slot after months offline", () => {
  expect(latestRoutineSlot(input({ missedSchedulePolicy: "run_once" }), date("2026-01-01T00:00Z"), date("2026-12-13T08:00Z"))).toBe("2026-12-12:09:00:UTC")
  expect(latestRoutineSlot(input({ missedSchedulePolicy: "run_once", scheduleType: "weekly", dayOfWeek: 1 }), date("2026-01-01T00:00Z"), date("2026-12-13T10:00Z"))).toBe("2026-12-07:09:00:UTC")
})
test("a committed cursor and timezone change cannot replay old slots", () => {
  expect(latestRoutineSlot(input({ missedSchedulePolicy: "run_once" }), date("2026-12-13T10:00Z"), date("2026-12-13T10:01Z"))).toBeNull()
  expect(latestRoutineSlot(input({ timezone: "Asia/Kolkata" }), date("2026-12-13T03:00Z"), date("2026-12-13T03:32Z"))).toBe("2026-12-13:09:00:Asia/Kolkata")
})
test("nonexistent DST times are skipped and repeated wall times have one delivery key", () => {
  expect(latestRoutineSlot(input({ timezone: "America/New_York", hour: 2, minute: 30 }), date("2026-03-08T00:00Z"), date("2026-03-08T08:00Z"))).toBeNull()
  const repeated = input({ timezone: "America/New_York", hour: 1, minute: 30 })
  expect(latestRoutineSlot(repeated, date("2026-11-01T00:00Z"), date("2026-11-01T05:32Z"))).toBe("2026-11-01:01:30:America/New_York")
  expect(latestRoutineSlot(repeated, date("2026-11-01T05:32Z"), date("2026-11-01T06:32Z"))).toBeNull()
})
