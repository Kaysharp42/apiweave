import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";

const pad = (value: number): string => String(value).padStart(2, "0");

/** A time field value: "08:30". */
export function timeValue(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`;
}

/** The timing fields a dialog starts with, from the schedule it opened with. */
export function initialTimingFields(schedule: ProjectSchedule | null): {
  readonly every: ScheduleTiming["every"];
  readonly weekday: number;
  readonly time: string;
  readonly minute: string;
} {
  const initial = schedule?.timing;
  return {
    every: initial?.every ?? "weekday",
    weekday: initial?.every === "week" ? initial.weekday : 1,
    time:
      initial !== undefined && initial.every !== "hour"
        ? timeValue(initial.hour, initial.minute)
        : "08:00",
    minute: initial !== undefined ? String(initial.minute) : "0",
  };
}

/** "08:30" as hour and minute, or null when it is not a time. */
export function parseTime(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour > 23 || minute > 59 ? null : { hour, minute };
}

/** A minute from 0 to 59 typed as text, or null. */
export function parseMinute(value: string): number | null {
  if (!/^\d{1,2}$/.test(value.trim())) return null;
  const minute = Number(value.trim());
  return Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : null;
}

/** The timing the fields stand for, or null while a field is not a valid time or minute. */
export function buildTiming(
  every: ScheduleTiming["every"],
  weekday: number,
  time: string,
  minute: string,
): ScheduleTiming | null {
  if (every === "hour") {
    const value = parseMinute(minute);
    return value === null ? null : { every: "hour", minute: value };
  }
  const parsed = parseTime(time);
  if (parsed === null) return null;
  return every === "week"
    ? { every: "week", weekday, hour: parsed.hour, minute: parsed.minute }
    : { every, hour: parsed.hour, minute: parsed.minute };
}

/** The minute and time fields when Runs changes; hourly and daily keep the same minute. */
export function moveMinute(
  from: ScheduleTiming["every"],
  to: ScheduleTiming["every"],
  time: string,
  minute: string,
): { readonly time: string; readonly minute: string } {
  if (to === "hour" && from !== "hour") {
    const parsed = parseTime(time);
    return { time, minute: parsed === null ? minute : String(parsed.minute) };
  }
  if (to !== "hour" && from === "hour") {
    const parsedMinute = parseMinute(minute);
    if (parsedMinute === null) return { time, minute };
    const parsed = parseTime(time);
    return { time: timeValue(parsed?.hour ?? 8, parsedMinute), minute };
  }
  return { time, minute };
}
