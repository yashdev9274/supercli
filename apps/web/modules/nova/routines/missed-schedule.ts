import { routineSlot, type RoutineInput } from "./contracts"

/** One latest eligible slot, even after a long outage. No backlog replay. */
export function latestRoutineSlot(input: RoutineInput, cursor: Date, now: Date): string | null {
  const lower = Math.max(cursor.getTime(), input.missedSchedulePolicy === "skip" ? now.getTime() - 5 * 60_000 : now.getTime() - 8 * 86_400_000)
  if (lower >= now.getTime()) return null
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: input.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  function wallTime(date: Date) {
    const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]))
    return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute) }
  }
  const today = wallTime(now)
  for (let day = 0; day < 9; day++) {
    const desired = Date.UTC(today.year, today.month - 1, today.day - day, input.hour, input.minute)
    let candidate = desired
    // Resolve wall time without relying on the worker's local timezone.
    for (let iteration = 0; iteration < 4; iteration++) {
      const parts = wallTime(new Date(candidate))
      const observed = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
      if (observed === desired) break
      candidate += desired - observed
    }
    if (candidate > now.getTime() || candidate <= lower) continue
    const parts = wallTime(new Date(candidate))
    if (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) !== desired) continue // nonexistent DST time
    const slot = routineSlot(input, new Date(candidate))
    if (slot) return slot
  }
  return null
}
