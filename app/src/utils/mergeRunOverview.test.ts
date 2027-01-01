import { describe, expect, it } from "vitest";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import { mergeRunOverview } from "./mergeRunOverview";

const PACE = { usualMs: null, recentMs: null, slower: false, slowerSince: null, failingSince: null, flips: 0, flaky: false };

const mark = (at: string, projectRunId: string | null = null): RunOverviewMark => ({
  runId: projectRunId === null ? `run-${at}` : null, projectRunId, status: "completed", trigger: "manual", at, durationMs: 1, environmentId: null,
  startedBy: null, failureMessage: null, workflowRev: null, iterationCount: 1,
});

const workflow = (workflowId: string, lastRunAt: string | null, slower = false): RunOverviewWorkflow => ({
  workflowId, name: workflowId, lastRunAt, marks: lastRunAt === null ? [] : [mark(lastRunAt)], pace: { ...PACE, slower },
});

const group = (projectId: string | null, workflows: RunOverviewWorkflow[], marks: RunOverviewMark[] = []): RunOverviewGroup => ({
  projectId,
  name: projectId,
  lastRunAt: [...marks.map((item) => item.at), ...workflows.map((item) => item.lastRunAt)].reduce<string | null>(
    (best, time) => (time !== null && (best === null || time > best) ? time : best), null),
  marks,
  latestProjectRun: null,
  workflows,
});

const overview = (...groups: RunOverviewGroup[]): RunOverview => ({ workspaceId: "ws", environmentId: null, runsPerWorkflow: 30, groups });

const T = (hour: number) => `2026-12-15T${String(hour).padStart(2, "0")}:00:00.000Z`;

describe("mergeRunOverview", () => {
  const current = overview(
    group("p1", [workflow("a", T(10)), workflow("b", T(9)), workflow("never", null)], [mark(T(8), "pr-1")]),
    group("p2", [workflow("c", T(7))]),
  );

  it("replaces the named workflows, re-orders by latest run, and leaves the rest as they were", () => {
    const scoped = overview(group("p1", [workflow("b", T(12), true)], [mark(T(12), "pr-2")]));
    const merged = mergeRunOverview(current, scoped, ["b"])!;

    const p1 = merged.groups[0]!;
    expect(p1.workflows.map((item) => item.workflowId)).toEqual(["b", "a", "never"]);
    expect(p1.workflows[0]!.pace.slower).toBe(true);
    expect(p1.workflows[1]).toBe(current.groups[0]!.workflows[0]);
    // The project's strip and time follow its new run; the other project is the same object.
    expect(p1.marks.map((item) => item.projectRunId)).toEqual(["pr-2"]);
    expect(p1.lastRunAt).toBe(T(12));
    expect(merged.groups[1]).toBe(current.groups[1]);
  });

  it("moves a project up when its workflow ran last, and keeps never-run order", () => {
    const merged = mergeRunOverview(current, overview(group("p2", [workflow("c", T(15))])), ["c"])!;
    expect(merged.groups.map((item) => item.projectId)).toEqual(["p2", "p1"]);
    expect(merged.groups[1]!.workflows.map((item) => item.workflowId)).toEqual(["a", "b", "never"]);
  });

  it("is not a merge when the two do not line up", () => {
    const answer = (...groups: RunOverviewGroup[]) => overview(...groups);
    // A requested workflow the answer lacks (deleted).
    expect(mergeRunOverview(current, answer(group("p1", [workflow("a", T(11))])), ["a", "b"])).toBeNull();
    // A project the screen does not have.
    expect(mergeRunOverview(current, answer(group("p9", [workflow("a", T(11))])), ["a"])).toBeNull();
    // A workflow that moved to another project.
    expect(mergeRunOverview(current, answer(group("p2", [workflow("a", T(11))])), ["a"])).toBeNull();
    // Another environment.
    expect(mergeRunOverview(current, { ...answer(group("p1", [workflow("a", T(11))])), environmentId: "env" }, ["a"])).toBeNull();
  });
});
