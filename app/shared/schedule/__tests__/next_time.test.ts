import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { ScheduleTiming } from "../../types/ScheduleTiming"
import { nextTime } from "../next_time"

const zone = process.env["TZ"]
beforeAll(() => {
  process.env["TZ"] = "Europe/Berlin"
})
afterAll(() => {
  if (zone === undefined) delete process.env["TZ"]
  else process.env["TZ"] = zone
})

const daily = (hour: number, minute: number): ScheduleTiming => ({ every: "day", hour, minute })

describe("nextTime", () => {
  it("runs in the zone the cases below are written for", () => {
    expect([new Date("2027-01-15T12:00:00Z").getTimezoneOffset(), new Date("2027-07-15T12:00:00Z").getTimezoneOffset()]).toEqual([-60, -120])
  })

  // Times carry their offset, so each is one instant. 2027 starts on a Friday.
  it.each<[string, ScheduleTiming, string, string]>([
    ["hour: later in this hour", { every: "hour", minute: 30 }, "2027-01-01T10:10+01:00", "2027-01-01T10:30+01:00"],
    ["hour: strictly after", { every: "hour", minute: 30 }, "2027-01-01T10:30+01:00", "2027-01-01T11:30+01:00"],
    ["hour: over the year's end", { every: "hour", minute: 5 }, "2026-12-31T23:30+01:00", "2027-01-01T00:05+01:00"],
    ["day: later today", daily(8, 0), "2027-01-01T07:59+01:00", "2027-01-01T08:00+01:00"],
    ["day: strictly after", daily(8, 0), "2027-01-01T08:00+01:00", "2027-01-02T08:00+01:00"],
    ["day: over a month's end", daily(8, 0), "2027-04-30T09:00+02:00", "2027-05-01T08:00+02:00"],
    ["day: over the year's end", daily(0, 0), "2026-12-31T12:00+01:00", "2027-01-01T00:00+01:00"],
    ["weekday: Friday to Monday", { every: "weekday", hour: 8, minute: 0 }, "2027-01-01T08:00+01:00", "2027-01-04T08:00+01:00"],
    ["week: the same day next week", { every: "week", weekday: 5, hour: 8, minute: 0 }, "2027-01-01T08:00+01:00", "2027-01-08T08:00+01:00"],
    ["week: Sunday", { every: "week", weekday: 0, hour: 8, minute: 0 }, "2027-01-01T08:00+01:00", "2027-01-03T08:00+01:00"],
    ["spring: 02:30 is not there, so it is the moved time", daily(2, 30), "2027-03-28T01:00+01:00", "2027-03-28T03:30+02:00"],
    ["spring: not twice", daily(2, 30), "2027-03-28T03:30+02:00", "2027-03-29T02:30+02:00"],
    ["spring: every hour goes on", { every: "hour", minute: 30 }, "2027-03-28T01:30+01:00", "2027-03-28T03:30+02:00"],
    ["autumn: the first 02:30", daily(2, 30), "2027-10-31T01:00+02:00", "2027-10-31T02:30+02:00"],
    ["autumn: not the second 02:30", daily(2, 30), "2027-10-31T02:30+02:00", "2027-11-01T02:30+01:00"],
    ["autumn: not from inside the repeated hour", daily(2, 30), "2027-10-31T02:10+01:00", "2027-11-01T02:30+01:00"],
    ["autumn: every hour has both", { every: "hour", minute: 30 }, "2027-10-31T02:30+02:00", "2027-10-31T02:30+01:00"],
    ["autumn: every hour from the second", { every: "hour", minute: 30 }, "2027-10-31T02:10+01:00", "2027-10-31T02:30+01:00"],
  ])("%s", (_name, timing, after, expected) => {
    expect(nextTime(timing, new Date(after)).toISOString()).toBe(new Date(expected).toISOString())
  })
})
