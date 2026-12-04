import { describe, expect, it } from "vitest";
import type { Run } from "@shared/types/Run";
import type { RunSummary } from "@shared/types/RunSummary";
import {
  deriveRunViewFacts,
  isLiveRunStatus,
  runViewNotice,
} from "./runViewFacts";

const summary = {
  runId: "r1",
  status: "failed",
  trigger: "manual",
  duration: 120,
  failedNodeCount: 2,
  iteration: { groupId: "g", index: 1, count: 3 },
  resumeFromRunId: "r0",
  createdAt: "2026-01-01T00:00:00.000Z",
} as unknown as RunSummary;

const fullRun = {
  runId: "r2",
  status: "completed",
  trigger: "schedule",
  duration: 5,
  failedNodes: ["a"],
  createdAt: "2026-02-01T00:00:00.000Z",
} as unknown as Run;

describe("deriveRunViewFacts", () => {
  it("reads the list row first", () => {
    expect(deriveRunViewFacts([summary], "r1", fullRun)).toEqual({
      status: "failed",
      createdAt: summary.createdAt,
      duration: 120,
      trigger: "manual",
      resumeFromRunId: "r0",
      failedCount: 2,
      iteration: summary.iteration,
    });
  });

  it("falls back to the full record when the list lacks the run", () => {
    expect(deriveRunViewFacts([], "r2", fullRun)).toMatchObject({
      status: "completed",
      duration: 5,
      trigger: "schedule",
      resumeFromRunId: null,
      failedCount: 1,
      iteration: null,
    });
  });

  it("shows a pending run before anything has loaded", () => {
    expect(deriveRunViewFacts([], "r3", null)).toMatchObject({
      status: "pending",
      createdAt: null,
      failedCount: 0,
    });
  });
});

describe("runViewNotice", () => {
  it("says nothing without a run or when the canvas shows it", () => {
    expect(runViewNotice(null, "r1", false, null)).toBeNull();
    expect(runViewNotice("r1", "r1", true, "r1")).toBeNull();
  });

  it("explains a live canvas and a stale read", () => {
    expect(runViewNotice("r1", "r2", true, null)).toMatch(/live run/);
    expect(runViewNotice("r1", "r2", false, "r1")).toMatch(/Select this run again/);
    expect(runViewNotice("r1", "r2", false, null)).toBeNull();
  });
});

describe("isLiveRunStatus", () => {
  it("is live while pending or running", () => {
    expect(isLiveRunStatus("running")).toBe(true);
    expect(isLiveRunStatus("pending")).toBe(true);
    expect(isLiveRunStatus("completed")).toBe(false);
  });
});
