import { describe, expect, it } from "vitest";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import { buildTiming, initialTimingFields, moveMinute, parseMinute, parseTime, timeValue } from "./scheduleTiming";

describe("scheduleTiming", () => {
  it.each<[string, string, { hour: number; minute: number } | null]>([
    ["two-digit hour", "08:30", { hour: 8, minute: 30 }],
    ["one-digit hour", "8:05", { hour: 8, minute: 5 }],
    ["midnight", "00:00", { hour: 0, minute: 0 }],
    ["last minute", "23:59", { hour: 23, minute: 59 }],
    ["missing minute", "08:3", null],
    ["no colon", "0830", null],
    ["hour out of range", "24:00", null],
    ["minute out of range", "08:60", null],
    ["empty", "", null],
  ])("parses a time: %s", (_name, value, expected) => {
    expect(parseTime(value)).toEqual(expected);
  });

  it.each<[string, string, number | null]>([
    ["zero", "0", 0],
    ["two digits", "30", 30],
    ["last minute", "59", 59],
    ["blank", "", null],
    ["letters", "x", null],
    ["too large", "60", null],
    ["negative", "-1", null],
    ["three digits", "100", null],
  ])("parses a minute: %s", (_name, value, expected) => {
    expect(parseMinute(value)).toBe(expected);
  });

  it("formats a time field value with two digits", () => {
    expect(timeValue(8, 5)).toBe("08:05");
  });

  it.each<[string, Parameters<typeof initialTimingFields>[0], ReturnType<typeof initialTimingFields>]>([
    ["none", null, { every: "weekday", weekday: 1, time: "08:00", minute: "0" }],
    ["hourly", { projectId: "p", timing: { every: "hour", minute: 30 }, environmentId: null, enabled: true, allowed: [], changed: false, nextAt: null, missed: null }, { every: "hour", weekday: 1, time: "08:00", minute: "30" }],
    ["weekly", { projectId: "p", timing: { every: "week", weekday: 0, hour: 6, minute: 5 }, environmentId: null, enabled: true, allowed: [], changed: false, nextAt: null, missed: null }, { every: "week", weekday: 0, time: "06:05", minute: "5" }],
  ])("starts the fields from the schedule: %s", (_name, schedule, expected) => {
    expect(initialTimingFields(schedule)).toEqual(expected);
  });

  it.each<[string, ScheduleTiming["every"], number, string, string, ScheduleTiming | null]>([
    ["hourly", "hour", 1, "08:30", "45", { every: "hour", minute: 45 }],
    ["daily", "day", 1, "06:45", "45", { every: "day", hour: 6, minute: 45 }],
    ["weekday", "weekday", 1, "08:00", "0", { every: "weekday", hour: 8, minute: 0 }],
    ["weekly", "week", 0, "23:59", "0", { every: "week", weekday: 0, hour: 23, minute: 59 }],
    ["hourly with a bad minute", "hour", 1, "08:00", "60", null],
    ["daily with a bad time", "day", 1, "8", "0", null],
  ])("builds the timing: %s", (_name, every, weekday, time, minute, expected) => {
    expect(buildTiming(every, weekday, time, minute)).toEqual(expected);
  });

  it.each<[string, ScheduleTiming["every"], ScheduleTiming["every"], string, string, string, string]>([
    ["daily to hourly takes the minute from the time", "day", "hour", "08:30", "5", "08:30", "30"],
    ["hourly to daily puts the minute into the time", "hour", "day", "08:00", "45", "08:45", "45"],
    ["hourly to daily keeps the hour the time had", "hour", "day", "10:15", "45", "10:45", "45"],
    ["hourly to weekday uses 8 when the time has no hour", "hour", "weekday", "", "45", "08:45", "45"],
    ["daily to hourly keeps the minute when the time is invalid", "day", "hour", "nope", "7", "nope", "7"],
    ["hourly to daily keeps the time when the minute is invalid", "hour", "day", "09:10", "x", "09:10", "x"],
    ["day to weekday only changes Runs", "day", "weekday", "08:15", "15", "08:15", "15"],
  ])("moves the minute: %s", (_name, from, to, time, minute, expectedTime, expectedMinute) => {
    expect(moveMinute(from, to, time, minute)).toEqual({
      time: expectedTime,
      minute: expectedMinute,
    });
  });
});
