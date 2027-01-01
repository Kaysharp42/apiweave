import { describe, expect, it } from "vitest";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import { addedSince, missedText, nextText, timingText } from "./scheduleText";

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

  it.each<
    [string, Parameters<typeof missedText>[0], Parameters<typeof missedText>[1], string | null]
  >([
    ["closed", { at: localIso(2027, 1, 1, 8, 0), reason: "closed" }, undefined, "Missed on Friday 1 January, 08:00: APIWeave was not running, or the computer was asleep."],
    ["running", { at: localIso(2027, 1, 1, 8, 0), reason: "running" }, undefined, "Missed on Friday 1 January, 08:00: the last run was still going."],
    ["refused with an environment", { at: localIso(2027, 1, 1, 8, 0), reason: "refused" }, { name: "Staging" }, "Not run on Friday 1 January, 08:00: it could not start. Run the project with Staging to see why."],
    ["refused without an environment", { at: localIso(2027, 1, 1, 8, 0), reason: "refused" }, null, "Not run on Friday 1 January, 08:00: it could not start. Run the project without an environment to see why."],
    ["refused while the environment name is unknown", { at: localIso(2027, 1, 1, 8, 0), reason: "refused" }, { name: null }, "Not run on Friday 1 January, 08:00: it could not start. Run the project to see why."],
    ["none", null, undefined, null],
  ])("missedText: %s", (_name, missed, environment, expected) => {
    expect(missedText(missed, environment)).toBe(expected);
  });
});

describe("addedSince", () => {
  const allowed: ProjectSchedule["allowed"] = [
    { workflowId: "wf-1", secretNames: ["A", "B"], destinations: ["https://a"], runsScripts: false },
    { workflowId: "wf-quiet", secretNames: [], destinations: [], runsScripts: true },
  ];
  const use = (over: Partial<ScheduleSecretUse> = {}): ScheduleSecretUse => ({
    workflowId: "wf-1",
    workflowName: "One",
    secretNames: ["A", "B"],
    destinations: ["https://a"],
    runsScripts: false,
    ...over,
  });

  it.each<[string, ScheduleSecretUse, ReturnType<typeof addedSince>]>([
    ["unchanged", use(), { workflow: false, secretNames: [], destinations: [], scripts: false }],
    ["a whole new workflow", use({ workflowId: "wf-new", workflowName: "New" }), { workflow: true, secretNames: [], destinations: [], scripts: false }],
    ["a new secret", use({ secretNames: ["A", "B", "C"] }), { workflow: false, secretNames: ["C"], destinations: [], scripts: false }],
    ["a new address", use({ destinations: ["https://a", "https://b"] }), { workflow: false, secretNames: [], destinations: ["https://b"], scripts: false }],
    ["a script that is new", use({ runsScripts: true }), { workflow: false, secretNames: [], destinations: [], scripts: true }],
    ["scripts already allowed", use({ workflowId: "wf-quiet", secretNames: [], destinations: [], runsScripts: true }), { workflow: false, secretNames: [], destinations: [], scripts: false }],
    ["a secret that is gone", use({ secretNames: ["A"] }), { workflow: false, secretNames: [], destinations: [], scripts: false }],
  ])("finds what is new: %s", (_name, current, expected) => {
    expect(addedSince(allowed, current)).toEqual(expected);
  });
});
