import { describe, expect, it } from "vitest";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { WorkflowNode } from "@shared/types/WorkflowNode";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";
import { edgesChanged, lastPassedVersion, nodeChanges } from "./lastPassCompare";

function mark(runId: string, status: RunOverviewMark["status"], workflowRev: number | null): RunOverviewMark {
  return {
    runId,
    projectRunId: null,
    status,
    trigger: "manual",
    at: "2026-12-16T09:00:00.000Z",
    durationMs: 100,
    environmentId: null,
    startedBy: null,
    failureMessage: null,
    workflowRev,
    iterationCount: 1,
  };
}

function revision(workflowRev: number, revisionId = `rev-${workflowRev}`): WorkflowRevisionSummary {
  return { revisionId, workflowId: "wf", source: "canvas", workflowRev, nodeCount: 1, edgeCount: 0, createdAt: "2026-12-16T09:10:00.000Z" };
}

const node = (nodeId: string, label: string, config: Record<string, unknown>, x = 0): WorkflowNode =>
  ({ nodeId, type: "http-request", label, position: { x, y: 0 }, config }) as WorkflowNode;

describe("lastPassedVersion", () => {
  const marks = [mark("a", "completed", 3), mark("b", "completed", 5), mark("c", "failed", 9), mark("d", "failed", 9)];

  it("finds the last pass before the run, not after it", () => {
    expect(lastPassedVersion(marks, "d", [revision(5)], 9)).toMatchObject({ kind: "kept", exact: true, pass: { runId: "b" } });
    expect(lastPassedVersion(marks, "b", [revision(3)], 9)).toMatchObject({ kind: "kept", exact: true, pass: { runId: "a" } });
  });

  it("falls back to the closest version kept after the pass, and says so", () => {
    expect(lastPassedVersion(marks, "d", [revision(4), revision(7), revision(6)], 9)).toMatchObject({ kind: "kept", exact: false, revision: { workflowRev: 6 } });
  });

  it("says when nothing was edited, nothing was kept, or nothing passed", () => {
    expect(lastPassedVersion(marks, "d", [], 5)).toMatchObject({ kind: "current" });
    expect(lastPassedVersion(marks, "d", [revision(2)], 9)).toMatchObject({ kind: "lost" });
    expect(lastPassedVersion([mark("x", "failed", 1)], "x", [], 1)).toEqual({ kind: "none", searched: 0 });
    expect(lastPassedVersion([mark("o", "failed", 1), mark("x", "failed", 1)], "x", [], 1)).toEqual({ kind: "none", searched: 1 });
    expect(lastPassedVersion([mark("p", "completed", null), mark("x", "failed", 1)], "x", [], 1)).toMatchObject({ kind: "unknown" });
  });
});

describe("nodeChanges", () => {
  it("lists added, changed (with their settings) and removed nodes, ignoring moves", () => {
    const before = [node("a", "Log in", { url: "/login" }), node("b", "Create", { url: "/orders", method: "POST" }), node("c", "Old", {})];
    const after = [node("a", "Log in", { url: "/login" }, 300), node("b", "Create order", { url: "/v2/orders", method: "POST" }), node("d", "Verify", {})];
    expect(nodeChanges(before, after)).toEqual([
      { nodeId: "b", name: "Create order", kind: "changed", fields: ["label", "url"] },
      { nodeId: "d", name: "Verify", kind: "added", fields: [] },
      { nodeId: "c", name: "Old", kind: "removed", fields: [] },
    ]);
  });
});

describe("nodeChanges key order", () => {
  it("does not report a config whose keys were only written in another order", () => {
    const before = [node("a", "Log in", { headers: { a: "1", b: "2" }, url: "/login" })];
    const after = [node("a", "Log in", { url: "/login", headers: { b: "2", a: "1" } })];
    expect(nodeChanges(before, after)).toEqual([]);
    expect(nodeChanges(before, [node("a", "Log in", { url: "/login", headers: { b: "3", a: "1" } })])).toEqual([
      { nodeId: "a", name: "Log in", kind: "changed", fields: ["headers"] },
    ]);
  });
});

describe("edgesChanged", () => {
  it("ignores storage order", () => {
    const one = { edgeId: "1", source: "a", target: "b" };
    const two = { edgeId: "2", source: "b", target: "c" };
    expect(edgesChanged([one, two], [two, one])).toBe(false);
    expect(edgesChanged([one, two], [one])).toBe(true);
  });
});
