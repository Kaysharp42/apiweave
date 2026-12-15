import { describe, expect, it } from "vitest";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import {
  describeRunOverview,
  formatRunClock,
  groupStatus,
  latestRunMark,
  needsAttention,
  projectStatusText,
  startedByLabel,
  workflowStatusText,
} from "./runOverviewText";

function mark(status: RunOverviewMark["status"], at = "2026-12-15T10:00:00.000Z", extra: Partial<RunOverviewMark> = {}): RunOverviewMark {
  return {
    runId: status === "skipped" ? null : `run-${at}`,
    projectRunId: null,
    status,
    at,
    durationMs: 100,
    environmentId: null,
    startedBy: { kind: "user" },
    failureMessage: null,
    workflowRev: 1,
    iterationCount: 1,
    ...extra,
  };
}

function workflow(name: string, marks: RunOverviewMark[]): RunOverviewWorkflow {
  return {
    workflowId: name,
    name,
    lastRunAt: marks.at(-1)?.at ?? null,
    marks,
    pace: { usualMs: null, recentMs: null, slower: false, slowerSince: null, failingSince: null, flips: 0, flaky: false },
  };
}

function group(workflows: RunOverviewWorkflow[], extra: Partial<RunOverviewGroup> = {}): RunOverviewGroup {
  return { projectId: "p1", name: "Checkout", lastRunAt: null, marks: [], latestProjectRun: null, workflows, ...extra };
}

function overview(groups: RunOverviewGroup[]): RunOverview {
  return { workspaceId: "ws", environmentId: null, defaultEnvironmentId: null, runsPerWorkflow: 30, groups };
}

describe("describeRunOverview", () => {
  it("says nothing has run when no workflow or project ran", () => {
    expect(describeRunOverview(overview([group([workflow("Draft", [])])]), "staging")).toMatchObject({
      tone: "empty",
      title: "Nothing has run on staging yet",
    });
  });

  it("names the failing workflows, and who is running", () => {
    const headline = describeRunOverview(
      overview([
        group([
          workflow("Create order", [mark("completed"), mark("failed")]),
          workflow("Refund", [mark("failed"), mark("skipped")]),
          workflow("Login", [mark("running")]),
        ]),
      ]),
    );
    expect(headline).toEqual({
      tone: "failing",
      title: "2 workflows are failing",
      detail: "Create order and Refund failed their last run. Login is running now.",
    });
  });

  it("keeps the list short", () => {
    const names = ["A", "B", "C", "D", "E"];
    const headline = describeRunOverview(overview([group(names.map((name) => workflow(name, [mark("failed")])))]));
    expect(headline.detail).toBe("A, B, C and 2 more failed their last run.");
  });

  it("says everything passed, and does not call a cancelled run a pass", () => {
    expect(describeRunOverview(overview([group([workflow("A", [mark("completed")]), workflow("B", [mark("completed")])])]))).toMatchObject({
      tone: "passing",
      title: "All 2 workflows passed their last run",
      detail: "",
    });
    expect(describeRunOverview(overview([group([workflow("A", [mark("completed")]), workflow("B", [mark("cancelled")])])]))).toMatchObject({
      tone: "settled",
      title: "No workflow is failing",
    });
  });
});

describe("row text", () => {
  it("reads a workflow's last run, a skip, and a workflow that never ran", () => {
    expect(workflowStatusText(workflow("A", [mark("failed", undefined, { failureMessage: "POST /orders → 500" })]))).toEqual({
      text: "POST /orders → 500",
      failed: true,
    });
    expect(workflowStatusText(workflow("A", [mark("completed")]))).toEqual({ text: "Passed", failed: false });
    expect(workflowStatusText(workflow("A", [])).text).toBe("Never run");
    const skipped = mark("skipped", "2026-12-15T11:20:00.000Z");
    expect(workflowStatusText(workflow("A", [skipped])).text).toBe(`Not reached at ${formatRunClock(skipped.at)}`);
    // A skip is not a run of its own: the failure before it is still the latest run.
    expect(latestRunMark(workflow("A", [mark("failed"), skipped]))?.status).toBe("failed");
  });

  it("reads a project's last project run", () => {
    const run = (status: ProjectRun["status"], statuses: ProjectRun["items"][number]["status"][]): ProjectRun => ({
      projectRunId: "pr",
      projectId: "p1",
      environmentId: null,
      status,
      startedAt: "2026-12-15T10:00:00.000Z",
      finishedAt: null,
      items: statuses.map((itemStatus, index) => ({
        workflowId: `w${index}`,
        workflowName: `Workflow ${index}`,
        continueOnFail: false,
        runId: null,
        status: itemStatus,
        durationMs: null,
      })),
    });
    expect(projectStatusText(group([], { latestProjectRun: run("running", ["completed", "running", "pending"]) })).text).toBe("Running, 2 of 3");
    expect(projectStatusText(group([], { latestProjectRun: run("failed", ["completed", "failed", "skipped"]) }))).toEqual({
      text: "Stopped at Workflow 1",
      failed: true,
    });
    expect(projectStatusText(group([], { latestProjectRun: run("failed", ["failed", "completed"]) })).text).toBe("1 of 2 failed");
    // Without a project run, the row speaks for its workflows.
    expect(projectStatusText(group([workflow("A", [])]))).toEqual({ text: "Never run", failed: false });
    expect(projectStatusText(group([workflow("A", [mark("completed")])], { projectId: null }))).toEqual({ text: "Passing", failed: false });
    expect(projectStatusText(group([workflow("A", [mark("failed")]), workflow("B", [mark("failed")])]))).toEqual({
      text: "2 workflows failing",
      failed: true,
    });
  });

  it("gives a group the glyph of what matters most in it", () => {
    const passedRun = (status: ProjectRun["status"]): ProjectRun => ({
      projectRunId: "pr",
      projectId: "p1",
      environmentId: null,
      status,
      startedAt: "2026-12-15T10:00:00.000Z",
      finishedAt: null,
      items: [],
    });
    expect(groupStatus(group([workflow("A", [mark("failed")])], { latestProjectRun: passedRun("completed") }))).toBe("failed");
    expect(groupStatus(group([workflow("A", [mark("completed")])], { latestProjectRun: passedRun("running") }))).toBe("running");
    expect(groupStatus(group([workflow("A", [mark("running")]), workflow("B", [mark("completed")])]))).toBe("running");
    expect(groupStatus(group([workflow("A", [mark("completed")])]))).toBe("completed");
    expect(groupStatus(group([workflow("A", [])]))).toBe("none");
  });

  it("opens a group on its own when something in it failed", () => {
    expect(needsAttention(group([workflow("A", [mark("failed")])]))).toBe(true);
    expect(needsAttention(group([workflow("A", [mark("completed")])]))).toBe(false);
  });

  it("names who started a run", () => {
    expect(startedByLabel({ kind: "user" })).toBe("You");
    expect(startedByLabel({ kind: "agent", name: "claude-code" })).toBe("claude-code");
    expect(startedByLabel({ kind: "project", projectRunId: "pr", agent: "codex" })).toBe("Project run · codex");
    expect(startedByLabel({ kind: "call", parentRunId: "r" })).toBe("Called by a workflow");
    expect(startedByLabel(null)).toBeNull();
  });
});

describe("formatRunClock", () => {
  const now = new Date(2026, 11, 15, 14, 30);
  it("shows the time today, the weekday this week, the date before that", () => {
    const today = new Date(2026, 11, 15, 9, 5);
    const earlier = new Date(2026, 11, 13, 9, 5);
    const lastMonth = new Date(2026, 10, 2, 9, 5);
    const time = (date: Date) => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(formatRunClock(today.toISOString(), now)).toBe(time(today));
    expect(formatRunClock(earlier.toISOString(), now)).toBe(`${earlier.toLocaleDateString([], { weekday: "short" })} ${time(earlier)}`);
    expect(formatRunClock(lastMonth.toISOString(), now)).toContain(time(lastMonth));
    expect(formatRunClock(lastMonth.toISOString(), now)).not.toBe(time(lastMonth));
  });
});
