import type { ScheduleTiming } from "../types/ScheduleTiming"

const HOUR_MS = 60 * 60 * 1000

/**
 * The first time of `timing` strictly after `after`, in local time. A time the
 * clock skips in spring runs at the moment it is moved to; one it shows twice
 * in autumn runs once.
 */
export function nextTime(timing: ScheduleTiming, after: Date): Date {
  const next = new Date(after)
  if (timing.every === "hour") {
    next.setMinutes(timing.minute, 0, 0)
    // In elapsed time: by the clock's hours, the repeated hour in autumn would be skipped.
    while (next <= after) next.setTime(next.getTime() + HOUR_MS)
    return next
  }
  next.setHours(timing.hour, timing.minute, 0, 0)
  while (next <= after || !isItsDay(timing, next.getDay())) {
    next.setDate(next.getDate() + 1)
    // Again: a day without this time moved it, and the move must not carry over.
    next.setHours(timing.hour, timing.minute, 0, 0)
  }
  return next
}

function isItsDay(timing: ScheduleTiming, day: number): boolean {
  if (timing.every === "week") return day === timing.weekday
  return timing.every !== "weekday" || (day >= 1 && day <= 5)
}
