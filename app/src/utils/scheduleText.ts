import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ScheduleTiming } from "@shared/types/ScheduleTiming";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import { appName } from "@shared/utils/appName";

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const pad = (value: number): string => String(value).padStart(2, "0");
const clockText = (date: Date): string =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}`;

function dayTimeText(date: Date): string {
  return `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}, ${clockText(date)}`;
}

function sameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

/** A schedule's timing in one line: "Every weekday at 08:00". */
export function timingText(timing: ScheduleTiming): string {
  if (timing.every === "hour") return `Every hour at :${pad(timing.minute)}`;
  const at = `${pad(timing.hour)}:${pad(timing.minute)}`;
  if (timing.every === "day") return `Every day at ${at}`;
  if (timing.every === "weekday") return `Every weekday at ${at}`;
  return `Every ${WEEKDAYS[timing.weekday]} at ${at}`;
}

/** The next run in local time: "Next: Monday 4 January, 08:00" or today/tomorrow. */
export function nextText(nextAt: string, now: Date): string {
  const date = new Date(nextAt);
  if (sameDay(date, now)) return `Next: today, ${clockText(date)}`;
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  );
  if (sameDay(date, tomorrow)) return `Next: tomorrow, ${clockText(date)}`;
  return `Next: ${dayTimeText(date)}`;
}

/** The last time a schedule could not run, or null when none was missed. */
export function missedText(
  missed: ProjectSchedule["missed"],
  environment?: { readonly name: string | null } | null,
): string | null {
  if (missed === null) return null;
  const at = dayTimeText(new Date(missed.at));
  if (missed.reason === "closed") {
    return `Missed on ${at}: ${appName()} was not running, or the computer was asleep.`;
  }
  if (missed.reason === "running") {
    return `Missed on ${at}: the last run was still going.`;
  }
  if (environment === null) {
    return `Not run on ${at}: it could not start. Run the project without an environment to see why.`;
  }
  if (environment !== undefined && environment.name !== null) {
    return `Not run on ${at}: it could not start. Run the project with ${environment.name} to see why.`;
  }
  return `Not run on ${at}: it could not start. Run the project to see why.`;
}

/** What one workflow sends now that the last save did not allow. */
export function addedSince(
  allowed: ProjectSchedule["allowed"],
  use: ScheduleSecretUse,
): {
  readonly workflow: boolean;
  readonly secretNames: string[];
  readonly destinations: string[];
  readonly scripts: boolean;
} {
  const prior = allowed.find((entry) => entry.workflowId === use.workflowId);
  if (prior === undefined) {
    return { workflow: true, secretNames: [], destinations: [], scripts: false };
  }
  return {
    workflow: false,
    secretNames: use.secretNames.filter((name) => !prior.secretNames.includes(name)),
    destinations: use.destinations.filter((destination) => !prior.destinations.includes(destination)),
    scripts: use.runsScripts && !prior.runsScripts,
  };
}
