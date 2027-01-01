import { describe, expect, it } from "vitest";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import {
  describeRunMark,
  describeRunOverview,
  formatRunClock,
  groupStatus,
  isSlower,
  latestRunMark,
  markBarFraction,
  needsAttention,
  paceChange,
  passRate,
  projectStatusText,
  slowMarkIndexes,
  startedByLabel,
  stripReferenceMs,
  workflowStatusText,
} from "./runOverviewText";

function mark(status: RunOverviewMark["status"], at = "2026-12-15T10:00:00.000Z", extra: Partial<RunOverviewMark> = {}): RunOverviewMark {
  return {
    runId: status === "skipped" ? null : `run-${at}`,
    projectRunId: null,
    status,
    trigger: "manual",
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
  return { workspaceId: "ws", environmentId: null, runsPerWorkflow: 30, groups };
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

function withPace(base: RunOverviewWorkflow, pace: Partial<RunOverviewWorkflow["pace"]>): RunOverviewWorkflow {
  return { ...base, pace: { ...base.pace, ...pace } };
}

const hourAt = (hour: number): string => `2026-12-15T${String(hour).padStart(2, "0")}:00:00.000Z`;

describe("pace", () => {
  const passes = [8, 9, 10, 11, 12].map((hour) => mark("completed", hourAt(hour)));

  it("names a slowdown by how much and since when, and says so even when the start is unknown", () => {
    const slow = withPace(workflow("A", passes), { usualMs: 1100, recentMs: 1520, slower: true, slowerSince: hourAt(10) });
    expect(paceChange(slow)).toEqual({ kind: "slower", text: `+420ms slower since ${formatRunClock(hourAt(10))}` });
    expect(paceChange(withPace(slow, { recentMs: 2300 }))?.text).toBe(`+1.20s slower since ${formatRunClock(hourAt(10))}`);
    expect(paceChange(withPace(slow, { slowerSince: null }))?.text).toBe("+420ms slower");
    expect(paceChange(withPace(slow, { usualMs: null, slowerSince: null }))?.text).toBe("Slower than usual");
  });

  it("says a failure, ahead of a slowdown, and a flaky workflow by its flips", () => {
    const failing = withPace(workflow("A", [...passes, mark("failed", hourAt(13))]), {
      failingSince: hourAt(13),
      slower: true,
      usualMs: 100,
      recentMs: 300,
    });
    expect(paceChange(failing)).toEqual({ kind: "failing", text: `Failing since ${formatRunClock(hourAt(13))}` });
    expect(isSlower(failing)).toBe(false);
    expect(paceChange(withPace(workflow("A", passes), { flaky: true, flips: 4 }))).toEqual({ kind: "flaky", text: "Flaky — 4 flips" });
    expect(paceChange(workflow("A", passes))).toBeNull();
  });

  it("marks the passes from the start of the slowdown, or the newest five when it is unknown", () => {
    const marks = [7, 8, 9, 10, 11, 12, 13].map((hour) => mark(hour === 12 ? "failed" : "completed", hourAt(hour)));
    const slow = withPace(workflow("A", marks), { slower: true, slowerSince: hourAt(9) });
    // Hour 12 is a failure, not a slow pass.
    expect([...slowMarkIndexes(slow)]).toEqual([2, 3, 4, 6]);
    expect([...slowMarkIndexes(withPace(slow, { slowerSince: null }))]).toEqual([1, 2, 3, 4, 6]);
    expect(slowMarkIndexes(workflow("A", marks)).size).toBe(0);
  });

  it("draws bars against twice the usual time, or the strip's own median without one", () => {
    expect(markBarFraction(1100, 2200)).toBe(0.5);
    expect(markBarFraction(9000, 2200)).toBe(1);
    expect(markBarFraction(null, 2200)).toBe(0);
    expect(stripReferenceMs([], 1100)).toBe(2200);
    const durations = [100, 300, 200].map((durationMs, index) => mark("completed", hourAt(8 + index), { durationMs }));
    expect(stripReferenceMs([...durations, mark("failed", hourAt(12), { durationMs: 99_999 })], null)).toBe(400);
    expect(stripReferenceMs([], null)).toBe(1);
  });

  it("mentions a slowdown in the headline when nothing is failing", () => {
    const slow = withPace(workflow("Checkout", passes), { slower: true, slowerSince: hourAt(10) });
    expect(describeRunOverview(overview([group([slow, workflow("Refund", passes)])])).detail).toBe(`Checkout is slower since ${formatRunClock(hourAt(10))}.`);
    expect(describeRunOverview(overview([group([withPace(slow, { slowerSince: null }), withPace(workflow("B", passes), { slower: true })])])).detail).toBe(
      "Checkout and B are slower than usual.",
    );
  });
});

describe("row text", () => {
  it("reads a workflow's last run, a skip, and a workflow that never ran", () => {
    expect(workflowStatusText(workflow("A", [mark("failed", undefined, { failureMessage: "POST /orders → 500" })]))).toEqual({
      text: "POST /orders → 500",
      tone: "error",
    });
    expect(workflowStatusText(workflow("A", [mark("completed")]))).toEqual({ text: "Passed", tone: "success" });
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
      workspaceId: "ws-1",
      environmentId: null,
      trigger: "manual",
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
      tone: "error",
    });
    expect(projectStatusText(group([], { latestProjectRun: run("failed", ["failed", "completed"]) })).text).toBe("1 of 2 failed");
    // Without a project run, the row speaks for its workflows.
    expect(projectStatusText(group([workflow("A", [])]))).toEqual({ text: "Never run", tone: "neutral" });
    expect(projectStatusText(group([workflow("A", [mark("completed")])], { projectId: null }))).toEqual({ text: "Passing", tone: "success" });
    expect(projectStatusText(group([withPace(workflow("A", [mark("completed")]), { flaky: true })], { projectId: null }))).toEqual({
      text: "Passing · 1 flaky",
      tone: "success",
    });
    expect(projectStatusText(group([withPace(workflow("A", [mark("completed")]), { slower: true })], { projectId: null }))).toEqual({
      text: "1 workflow slower",
      tone: "warning",
    });
    expect(projectStatusText(group([workflow("A", [mark("failed")]), workflow("B", [mark("failed")])]))).toEqual({
      text: "2 workflows failing",
      tone: "error",
    });
  });

  it("gives a group the glyph of what matters most in it", () => {
    const passedRun = (status: ProjectRun["status"]): ProjectRun => ({
      projectRunId: "pr",
      projectId: "p1",
      workspaceId: "ws-1",
      environmentId: null,
      trigger: "manual",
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

  it("opens a group on its own when something in it failed or got slower", () => {
    expect(needsAttention(group([workflow("A", [mark("failed")])]))).toBe(true);
    expect(needsAttention(group([withPace(workflow("A", [mark("completed")]), { slower: true })], { projectId: "p2" }))).toBe(true);
    expect(needsAttention(group([workflow("A", [mark("completed")])], { projectId: "p2" }))).toBe(false);
    // A failing workflow is attention-worthy on its failure alone, not counted twice.
    expect(needsAttention(group([withPace(workflow("A", [mark("failed")]), { slower: true })]))).toBe(true);
  });

  it("names who started a run, and Schedule for a scheduled one", () => {
    expect(startedByLabel({ kind: "user" })).toBe("You");
    expect(startedByLabel({ kind: "agent", name: "claude-code" })).toBe("claude-code");
    expect(startedByLabel({ kind: "project", projectRunId: "pr", agent: "codex" })).toBe("Project run · codex");
    expect(startedByLabel({ kind: "project", projectRunId: "pr" }, "schedule")).toBe("Project run · schedule");
    expect(startedByLabel(null, "schedule")).toBe("Schedule");
    expect(startedByLabel({ kind: "call", parentRunId: "r" })).toBe("Called by a workflow");
    expect(startedByLabel(null)).toBeNull();
    expect(
      describeRunMark(
        mark("completed", undefined, {
          trigger: "schedule",
          startedBy: { kind: "project", projectRunId: "pr" },
        }),
        () => null,
      ),
    ).toContain("Project run · schedule");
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

describe("passRate", () => {
  it("counts passed against passed and failed, ignoring other statuses", () => {
    expect(passRate([mark("completed"), mark("completed"), mark("failed"), mark("cancelled")])).toEqual({ percent: 66, passed: 2, total: 3, tone: "error" });
    expect(passRate(Array.from({ length: 20 }, () => mark("completed")))).toMatchObject({ percent: 100, tone: "success" });
    expect(passRate([...Array.from({ length: 9 }, () => mark("completed")), mark("failed")])).toMatchObject({ percent: 90, tone: "warning" });
  });

  it("says nothing with fewer than two decided runs", () => {
    expect(passRate([mark("completed")])).toBeNull();
    expect(passRate([mark("completed"), mark("running")])).toBeNull();
  });
});
