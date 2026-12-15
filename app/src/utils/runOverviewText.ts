import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import type { RunStartedBy } from "@shared/types/RunStartedBy";
import type { RunOverviewHeadline } from "../types/RunOverviewHeadline";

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

/** A group opens on its own when one of its workflows, or its last project run, failed. */
export function needsAttention(group: RunOverviewGroup): boolean {
  return group.latestProjectRun?.status === "failed" || group.workflows.some(isFailing);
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
      detail: "Runs show up here as they happen, newest first, whoever starts them: you on the canvas, a project run, or an agent.",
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

  const settled = ran.length - running.length;
  return {
    tone: "passing",
    title:
      settled === 0
        ? `${count(running.length, "workflow is", "workflows are")} running${where}`
        : ran.length === 1
          ? `${ran[0]!.name} passed its last run${where}`
          : `All ${ran.length} workflows passed their last run${where}`,
    detail: runningSentence.trim(),
  };
}

/** A run's time of day today, its weekday this week, else its date. */
export function formatRunClock(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (date.getTime() >= startOfToday) return time;
  if (date.getTime() >= startOfToday - 6 * 86_400_000) {
    return `${date.toLocaleDateString([], { weekday: "short" })} ${time}`;
  }
  return `${date.toLocaleDateString([], { day: "numeric", month: "short" })} ${time}`;
}

/** Who started a run, in words; null on a run recorded before this was tracked. */
export function startedByLabel(startedBy: RunStartedBy | null): string | null {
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
export function workflowStatusText(workflow: RunOverviewWorkflow, now?: Date): { readonly text: string; readonly failed: boolean } {
  const latest = workflow.marks[workflow.marks.length - 1];
  if (latest === undefined) return { text: "Never run", failed: false };
  if (latest.status === "skipped") {
    return { text: `Not reached at ${formatRunClock(latest.at, now)}`, failed: false };
  }
  switch (latest.status) {
    case "failed":
      return { text: latest.failureMessage ?? "Failed", failed: true };
    case "running":
      return { text: "Running", failed: false };
    case "pending":
      return { text: "Queued", failed: false };
    case "completed":
      return { text: "Passed", failed: false };
    case "cancelled":
      return { text: "Cancelled", failed: false };
    case "interrupted":
      return { text: "Interrupted", failed: false };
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

/** Without a project run to describe: how many of the group's workflows are failing, if any. */
function workflowsSummary(group: RunOverviewGroup): { readonly text: string; readonly failed: boolean } {
  const failing = group.workflows.filter(isFailing).length;
  if (failing > 0) return { text: `${count(failing, "workflow", "workflows")} failing`, failed: true };
  return { text: group.workflows.some((workflow) => latestRunMark(workflow) !== null) ? "Passing" : "Never run", failed: false };
}

/** What a project's row says about its last project run, or about its workflows when it has none. */
export function projectStatusText(group: RunOverviewGroup): { readonly text: string; readonly failed: boolean } {
  const run = group.latestProjectRun;
  if (group.projectId === null || run === null) return workflowsSummary(group);
  const total = run.items.length;
  switch (run.status) {
    case "running": {
      const current = run.items.findIndex((item) => item.status === "running");
      return { text: `Running, ${current === -1 ? 1 : current + 1} of ${total}`, failed: false };
    }
    case "failed": {
      const stoppedAt = run.items.find((item) => item.status === "failed");
      const skipped = run.items.some((item) => item.status === "skipped");
      const failedCount = run.items.filter((item) => item.status === "failed").length;
      return {
        text: stoppedAt !== undefined && skipped ? `Stopped at ${stoppedAt.workflowName}` : `${failedCount} of ${total} failed`,
        failed: true,
      };
    }
    case "completed":
      return { text: `Passed, ${total} of ${total}`, failed: false };
    case "cancelled":
      return { text: "Cancelled", failed: false };
    case "interrupted":
      return { text: "Interrupted", failed: false };
    case "pending":
      return { text: "Queued", failed: false };
  }
}
