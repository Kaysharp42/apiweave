import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import type { RunStartedBy } from "@shared/types/RunStartedBy";
import type { RunOverviewHeadline } from "../types/RunOverviewHeadline";
import type { RunPaceChange } from "../types/RunPaceChange";
import type { RunPassRate } from "../types/RunPassRate";
import type { RunStatusTone } from "../types/RunStatusTone";
import { formatRunDuration } from "./formatRunTime";
import { RUN_STATUS_BADGE } from "../constants/runStatus";
import { offers } from "./offers";

/** A workflow's newest mark that is a run of its own: a project run that skipped it is not one. */
export function latestRunMark(workflow: RunOverviewWorkflow): RunOverviewMark | null {
  for (let index = workflow.marks.length - 1; index >= 0; index--) {
    const mark = workflow.marks[index]!;
    if (mark.status !== "skipped") return mark;
  }
  return null;
}

/** Whether a workflow's last run failed. */
export function isFailing(workflow: RunOverviewWorkflow): boolean {
  return latestRunMark(workflow)?.status === "failed";
}

/** A group opens on its own when one of its workflows failed or got slower, or its last project run failed. */
export function needsAttention(group: RunOverviewGroup): boolean {
  return group.latestProjectRun?.status === "failed" || group.workflows.some((workflow) => isFailing(workflow) || isSlower(workflow));
}

/** Whether a workflow is failing now: its last run failed, or it is re-running after a failure that has not cleared. */
function failingNow(workflow: RunOverviewWorkflow): boolean {
  return isFailing(workflow) || workflow.pace.failingSince !== null;
}

/** Whether a workflow's passes got slower. A failure takes precedence: it is the thing to read first. */
export function isSlower(workflow: RunOverviewWorkflow): boolean {
  return workflow.pace.slower && !failingNow(workflow);
}

/** How many of the newest passes are called slow when the overview cannot say when the slowdown began. */
const SLOW_PASSES_WITHOUT_START = 5;

/**
 * The passes of a slower workflow that belong to the slowdown, as indexes into
 * its marks: the passes from `slowerSince` on, or its newest few when that is unknown.
 */
export function slowMarkIndexes(workflow: RunOverviewWorkflow): ReadonlySet<number> {
  if (!isSlower(workflow)) return new Set();
  const passes = workflow.marks.flatMap((mark, index) => (mark.status === "completed" ? [index] : []));
  const { slowerSince } = workflow.pace;
  if (slowerSince === null) return new Set(passes.slice(-SLOW_PASSES_WITHOUT_START));
  const since = Date.parse(slowerSince);
  return new Set(passes.filter((index) => Date.parse(workflow.marks[index]!.at) >= since));
}

/** A time difference in the same form as every other duration on the page: "420ms", "1.20s". */
function formatPaceDelta(ms: number): string {
  return formatRunDuration(Math.round(ms));
}

/** "+420ms slower since 14:05": how much slower recent passes are than usual, and since when, as far as known. */
export function slowerText(pace: { readonly usualMs: number | null; readonly recentMs: number | null; readonly slowerSince: string | null }, now?: Date): string {
  const by = pace.usualMs !== null && pace.recentMs !== null ? `+${formatPaceDelta(pace.recentMs - pace.usualMs)} slower` : "Slower than usual";
  return pace.slowerSince === null ? by : `${by} since ${formatRunClock(pace.slowerSince, now)}`;
}

/**
 * What changed about a workflow, in a phrase for the Change column: it is
 * failing (since when), it got slower (by how much, since when), or it flips
 * between passing and failing. Null when nothing did.
 */
export function paceChange(workflow: RunOverviewWorkflow, now?: Date): RunPaceChange | null {
  const { pace } = workflow;
  if (failingNow(workflow)) {
    return { kind: "failing", text: pace.failingSince === null ? "Failing" : `Failing since ${formatRunClock(pace.failingSince, now)}` };
  }
  if (isSlower(workflow)) {
    return { kind: "slower", text: slowerText(pace, now) };
  }
  if (pace.flaky) return { kind: "flaky", text: `Flaky — ${count(pace.flips, "flip", "flips")}` };
  return null;
}

/** The scale a strip's bars are drawn against: twice the usual time, so a usual pass is half height. Without a usual, twice the strip's own median. */
export function stripReferenceMs(marks: readonly RunOverviewMark[], usualMs: number | null): number {
  if (usualMs !== null && usualMs > 0) return usualMs * 2;
  const durations = marks
    .filter((mark) => mark.status === "completed" && mark.durationMs !== null && mark.durationMs > 0)
    .map((mark) => mark.durationMs!)
    .sort((a, b) => a - b);
  if (durations.length === 0) return 1;
  const middle = Math.floor(durations.length / 2);
  const median = durations.length % 2 === 1 ? durations[middle]! : (durations[middle - 1]! + durations[middle]!) / 2;
  return median * 2;
}

/** A mark's bar as a fraction of the strip's full height: 0 for no duration, 1 at the reference and above. */
export function markBarFraction(durationMs: number | null, referenceMs: number): number {
  if (durationMs === null || durationMs <= 0 || referenceMs <= 0) return 0;
  return Math.min(1, durationMs / referenceMs);
}

const isLive = (mark: RunOverviewMark | null): boolean => mark?.status === "running" || mark?.status === "pending";

/** "Create order", "Create order and Refund", "A, B, C and 2 more". */
function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The Home page's opening sentence: what is failing, or that nothing is. The
 * environment's name, when the overview is filtered to one, says where.
 */
export function describeRunOverview(overview: RunOverview, environmentName?: string): RunOverviewHeadline {
  const where = environmentName === undefined ? "" : ` on ${environmentName}`;
  const workflows = overview.groups.flatMap((group) => group.workflows);
  const ran = workflows.filter((workflow) => latestRunMark(workflow) !== null);
  const anyProjectRun = overview.groups.some((group) => group.marks.length > 0);
  if (ran.length === 0 && !anyProjectRun) {
    return {
      tone: "empty",
      title: `Nothing has run${where} yet`,
      detail: `Runs show up here as they happen, newest first, whoever starts them: ${offers("agents") ? "you on the canvas, a project run, or an agent" : "you on the canvas or a project run"}.`,
    };
  }

  const running = ran.filter((workflow) => isLive(latestRunMark(workflow)));
  const runningSentence =
    running.length === 0
      ? ""
      : running.length === 1
        ? ` ${running[0]!.name} is running now.`
        : ` ${count(running.length, "workflow", "workflows")} are running now.`;

  const failing = ran.filter(isFailing);
  if (failing.length > 0) {
    return {
      tone: "failing",
      title: `${count(failing.length, "workflow is", "workflows are")} failing${where}`,
      detail: `${nameList(failing.map((workflow) => workflow.name))} failed ${failing.length === 1 ? "its" : "their"} last run.${runningSentence}`,
    };
  }

  const unsettled = ran.filter((workflow) => {
    const status = latestRunMark(workflow)?.status;
    return status === "cancelled" || status === "interrupted";
  });
  if (unsettled.length > 0) {
    return {
      tone: "settled",
      title: `No workflow is failing${where}`,
      detail: `${nameList(unsettled.map((workflow) => workflow.name))} did not finish ${unsettled.length === 1 ? "its" : "their"} last run: it was cancelled or interrupted.${runningSentence}`,
    };
  }

  const slower = ran.filter(isSlower);
  const slowerSentence =
    slower.length === 0
      ? ""
      : slower.length === 1
        ? `${slower[0]!.name} is slower${slower[0]!.pace.slowerSince === null ? " than usual" : ` since ${formatRunClock(slower[0]!.pace.slowerSince)}`}.`
        : `${nameList(slower.map((workflow) => workflow.name))} are slower than usual.`;

  const settled = ran.length - running.length;
  return {
    tone: "passing",
    title:
      settled === 0
        ? `${count(running.length, "workflow is", "workflows are")} running${where}`
        : ran.length === 1
          ? `${ran[0]!.name} passed its last run${where}`
          : `All ${ran.length} workflows passed their last run${where}`,
    detail: [slowerSentence, runningSentence.trim()].filter((sentence) => sentence !== "").join(" "),
  };
}

// Built once: `toLocale*String` builds a formatter per call, and Home names every mark it draws.
const CLOCK_TIME = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
const CLOCK_WEEKDAY = new Intl.DateTimeFormat([], { weekday: "short" });
const CLOCK_DATE = new Intl.DateTimeFormat([], { day: "numeric", month: "short" });

/** A run's time of day today, its weekday this week, else its date. */
export function formatRunClock(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const time = CLOCK_TIME.format(date);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (date.getTime() >= startOfToday) return time;
  if (date.getTime() >= startOfToday - 6 * 86_400_000) return `${CLOCK_WEEKDAY.format(date)} ${time}`;
  return `${CLOCK_DATE.format(date)} ${time}`;
}

/** A mark's tooltip and accessible name: what happened, when, how long, who and where, and why it failed. */
export function describeRunMark(
  mark: RunOverviewMark,
  environmentName: (environmentId: string | null) => string | null,
  isProject = false,
): string {
  const parts = [
    isProject ? `Project run ${RUN_STATUS_BADGE[mark.status].label.toLowerCase()}` : mark.status === "skipped" ? "Not reached" : RUN_STATUS_BADGE[mark.status].label,
    formatRunClock(mark.at),
    mark.status === "skipped" ? null : formatRunDuration(mark.durationMs),
    startedByLabel(mark.startedBy, mark.trigger),
    environmentName(mark.environmentId),
  ].filter((part): part is string => part !== null && part !== "—");
  const reason = mark.status === "failed" && mark.failureMessage !== null ? ` — ${mark.failureMessage}` : "";
  return `${parts.join(" · ")}${reason}`;
}

/** Who started a run, in words; null on a run recorded before this was tracked. */
export function startedByLabel(
  startedBy: RunStartedBy | null,
  trigger?: RunOverviewMark["trigger"],
): string | null {
  if (trigger === "schedule") {
    return startedBy?.kind === "project" ? "Project run · schedule" : "Schedule";
  }
  if (startedBy === null) return null;
  switch (startedBy.kind) {
    case "user":
      return "You";
    case "agent":
      return startedBy.name;
    case "project":
      return startedBy.agent === undefined ? "Project run" : `Project run · ${startedBy.agent}`;
    case "call":
      return "Called by a workflow";
  }
}

/** What a workflow's row says about its last run, and whether that reads as a failure. */
export function workflowStatusText(workflow: RunOverviewWorkflow, now?: Date): { readonly text: string; readonly tone: RunStatusTone } {
  const latest = workflow.marks[workflow.marks.length - 1];
  if (latest === undefined) return { text: "Never run", tone: "neutral" };
  if (latest.status === "skipped") {
    return { text: `Not reached at ${formatRunClock(latest.at, now)}`, tone: "neutral" };
  }
  switch (latest.status) {
    case "failed":
      return { text: latest.failureMessage ?? "Failed", tone: "error" };
    case "running":
      return { text: "Running", tone: "running" };
    case "pending":
      return { text: "Queued", tone: "neutral" };
    case "completed":
      return { text: "Passed", tone: "success" };
    case "cancelled":
      return { text: "Cancelled", tone: "neutral" };
    case "interrupted":
      return { text: "Interrupted", tone: "warning" };
  }
}

/**
 * A group's glyph: a failing workflow wins, then the last project run, then
 * the workflows' own last runs (running, else passed), else never run.
 */
export function groupStatus(group: RunOverviewGroup): RunOverviewMark["status"] | "none" {
  const latest = group.workflows.map(latestRunMark).filter((mark): mark is RunOverviewMark => mark !== null);
  if (latest.some((mark) => mark.status === "failed")) return "failed";
  if (group.latestProjectRun !== null) return group.latestProjectRun.status;
  if (latest.some(isLive)) return "running";
  return latest.length > 0 ? "completed" : "none";
}

/** Without a project run to describe: how many of the group's workflows are failing, else slower, if any. */
function workflowsSummary(group: RunOverviewGroup): { readonly text: string; readonly tone: RunStatusTone } {
  const failing = group.workflows.filter(isFailing).length;
  if (failing > 0) return { text: `${count(failing, "workflow", "workflows")} failing`, tone: "error" };
  // A group opens on its own for a slowdown; its row says why.
  const slower = group.workflows.filter(isSlower).length;
  if (slower > 0) return { text: `${count(slower, "workflow", "workflows")} slower`, tone: "warning" };
  if (!group.workflows.some((workflow) => latestRunMark(workflow) !== null)) return { text: "Never run", tone: "neutral" };
  // A flaky workflow does not open its group, so the closed row is where it is mentioned.
  const flaky = group.workflows.filter((workflow) => workflow.pace.flaky).length;
  return { text: flaky > 0 ? `Passing · ${count(flaky, "flaky", "flaky")}` : "Passing", tone: "success" };
}

/** What a project's row says about its last project run, or about its workflows when it has none. */
export function projectStatusText(group: RunOverviewGroup): { readonly text: string; readonly tone: RunStatusTone } {
  const run = group.latestProjectRun;
  if (group.projectId === null || run === null) return workflowsSummary(group);
  const total = run.items.length;
  switch (run.status) {
    case "running": {
      const current = run.items.findIndex((item) => item.status === "running");
      return { text: `Running, ${current === -1 ? 1 : current + 1} of ${total}`, tone: "running" };
    }
    case "failed": {
      const stoppedAt = run.items.find((item) => item.status === "failed");
      const skipped = run.items.some((item) => item.status === "skipped");
      const failedCount = run.items.filter((item) => item.status === "failed").length;
      return {
        text: stoppedAt !== undefined && skipped ? `Stopped at ${stoppedAt.workflowName}` : `${failedCount} of ${total} failed`,
        tone: "error",
      };
    }
    case "completed":
      return { text: `Passed, ${total} of ${total}`, tone: "success" };
    case "cancelled":
      return { text: "Cancelled", tone: "neutral" };
    case "interrupted":
      return { text: "Interrupted", tone: "warning" };
    case "pending":
      return { text: "Queued", tone: "neutral" };
  }
}

/**
 * How many of a strip's passed-or-failed runs passed, or null with fewer than
 * two of them to go on. Runs that were cancelled, interrupted, skipped or are
 * still going say nothing about whether the workflow works.
 */
export function passRate(marks: readonly RunOverviewMark[]): RunPassRate | null {
  const passed = marks.filter((mark) => mark.status === "completed").length;
  const total = passed + marks.filter((mark) => mark.status === "failed").length;
  if (total < 2) return null;
  const percent = Math.floor((passed / total) * 100);
  return { percent, passed, total, tone: percent >= 95 ? "success" : percent >= 80 ? "warning" : "error" };
}
