import { describe, expect, it } from "vitest";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import { missedText, nextText, timingText } from "./scheduleText";

const localIso = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string => new Date(year, month - 1, day, hour, minute).toISOString();

describe("scheduleText", () => {
  it.each<[string, ScheduleTiming, string]>([
    ["hour", { every: "hour", minute: 30 }, "Every hour at :30"],
    ["day", { every: "day", hour: 8, minute: 0 }, "Every day at 08:00"],
    ["weekday", { every: "weekday", hour: 8, minute: 0 }, "Every weekday at 08:00"],
    ["week", { every: "week", weekday: 5, hour: 8, minute: 0 }, "Every Friday at 08:00"],
  ])("timingText: %s", (_name, timing, expected) => {
    expect(timingText(timing)).toBe(expected);
  });

  it("nextText: today, tomorrow and a later date in local time", () => {
    const now = new Date(2027, 0, 4, 7, 0);
    expect(nextText(localIso(2027, 1, 4, 8, 0), now)).toBe("Next: today, 08:00");
    expect(nextText(localIso(2027, 1, 5, 8, 0), now)).toBe("Next: tomorrow, 08:00");
    expect(nextText(localIso(2027, 1, 11, 8, 0), now)).toBe("Next: Monday 11 January, 08:00");
    expect(nextText(localIso(2027, 1, 4, 16, 30), new Date(2027, 0, 1, 12, 0))).toBe("Next: Monday 4 January, 16:30");
  });

  it.each<[string, Parameters<typeof missedText>[0], string | null]>([
    ["closed", { at: localIso(2027, 1, 1, 8, 0), reason: "closed" }, "Missed on Friday 1 January, 08:00: APIWeave was not running."],
    ["running", { at: localIso(2027, 1, 1, 8, 0), reason: "running" }, "Missed on Friday 1 January, 08:00: the last run was still going."],
    ["refused", { at: localIso(2027, 1, 1, 8, 0), reason: "refused" }, "Not run on Friday 1 January, 08:00: it could not start. Run the project to see why."],
    ["none", null, null],
  ])("missedText: %s", (_name, missed, expected) => {
    expect(missedText(missed)).toBe(expected);
  });
});
