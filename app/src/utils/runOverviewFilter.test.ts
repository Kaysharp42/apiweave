import { describe, expect, it } from "vitest";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewGroup } from "@shared/types/RunOverviewGroup";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import {
  filterRunOverview,
  matchesOverviewFilter,
  runOverviewFilterCounts,
  sortRunOverview,
} from "./runOverviewFilter";

function mark(status: RunOverviewMark["status"], at = "2026-12-15T10:00:00.000Z"): RunOverviewMark {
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
  };
}

function workflow(
  name: string,
  options: {
    readonly status?: RunOverviewMark["status"];
    readonly lastRunAt?: string | null;
    readonly pace?: Partial<RunOverviewWorkflow["pace"]>;
  } = {},
): RunOverviewWorkflow {
  const status = options.status ?? "completed";
  const marks = options.status === null || options.status === undefined ? [] : [mark(status, options.lastRunAt ?? "2026-12-15T10:00:00.000Z")];
  return {
    workflowId: name,
    name,
    lastRunAt: options.lastRunAt === undefined ? (marks.at(-1)?.at ?? null) : options.lastRunAt,
    marks,
    pace: {
      usualMs: null,
      recentMs: null,
      slower: false,
      slowerSince: null,
      failingSince: null,
      flips: 0,
      flaky: false,
      ...options.pace,
    },
  };
}

const failing = (name: string, lastRunAt = "2026-12-15T10:00:00.000Z") =>
  workflow(name, { status: "failed", lastRunAt });

const slower = (name: string, delta: number | null = 400, lastRunAt = "2026-12-15T10:00:00.000Z") =>
  workflow(name, {
    lastRunAt,
    pace: {
      slower: true,
      usualMs: delta === null ? null : 1000,
      recentMs: delta === null ? 1500 : 1000 + delta,
    },
  });

function group(
  name: string,
  workflows: RunOverviewWorkflow[],
  extra: Partial<RunOverviewGroup> = {},
): RunOverviewGroup {
  return {
    projectId: name === "Not in a project" ? null : `p-${name}`,
    name: name === "Not in a project" ? null : name,
    lastRunAt: null,
    marks: [],
    latestProjectRun: null,
    workflows,
    ...extra,
  };
}

function overview(groups: RunOverviewGroup[]): RunOverview {
  return {
    workspaceId: "ws",
    environmentId: null,
    defaultEnvironmentId: null,
    runsPerWorkflow: 30,
    groups,
  };
}

const names = (runOverview: RunOverview): string[] =>
  runOverview.groups.flatMap((entry) => entry.workflows.map((entryWorkflow) => entryWorkflow.name));

describe("matchesOverviewFilter", () => {
  it("matches every workflow for all, failed last runs for failing, and non-failing slower workflows for slower", () => {
    const passing = workflow("Passing");
    const failed = failing("Failed");
    const slow = slower("Slow");
    const failedAndMarkedSlow = workflow("Failed and slow", {
      status: "failed",
      pace: { slower: true, usualMs: 1000, recentMs: 2000 },
    });
    const recovering = workflow("Recovering", {
      status: "completed",
      pace: { slower: true, failingSince: "2026-12-15T09:00:00.000Z" },
    });

    expect(matchesOverviewFilter(passing, "all")).toBe(true);
    expect(matchesOverviewFilter(failed, "failing")).toBe(true);
    expect(matchesOverviewFilter(passing, "failing")).toBe(false);
    expect(matchesOverviewFilter(slow, "slower")).toBe(true);
    expect(matchesOverviewFilter(passing, "slower")).toBe(false);
    expect(matchesOverviewFilter(failedAndMarkedSlow, "slower")).toBe(false);
    expect(matchesOverviewFilter(recovering, "slower")).toBe(false);
  });
});

describe("runOverviewFilterCounts", () => {
  it("counts all, failing, and slower workflows across every group", () => {
    const runOverview = overview([
      group("Checkout", [failing("Create order"), slower("Login"), workflow("Refund")]),
      group("Not in a project", [slower("Smoke"), workflow("Cleanup")]),
    ]);
    expect(runOverviewFilterCounts(runOverview)).toEqual({ all: 5, failing: 1, slower: 2 });
  });
});

describe("filterRunOverview", () => {
  it("keeps only matching workflows and drops groups with none, leaving project strips alone", () => {
    const strip = [mark("completed"), mark("failed")];
    const runOverview = overview([
      group("Checkout", [failing("Create order"), slower("Login"), workflow("Refund")], { marks: strip }),
      group("Catalog", [workflow("Search")]),
      group("Not in a project", [failing("Smoke")]),
    ]);

    const failingOnly = filterRunOverview(runOverview, "failing");
    expect(failingOnly.groups.map((entry) => entry.name ?? "Not in a project")).toEqual(["Checkout", "Not in a project"]);
    expect(names(failingOnly)).toEqual(["Create order", "Smoke"]);
    expect(failingOnly.groups[0]!.marks).toBe(strip);

    const slowerOnly = filterRunOverview(runOverview, "slower");
    expect(slowerOnly.groups.map((entry) => entry.name)).toEqual(["Checkout"]);
    expect(names(slowerOnly)).toEqual(["Login"]);

    expect(filterRunOverview(runOverview, "all")).toBe(runOverview);
    expect(runOverview.groups[0]!.workflows).toHaveLength(3);
  });
});

describe("sortRunOverview", () => {
  it("keeps the overview's order for the latest-run sort", () => {
    const runOverview = overview([group("Checkout", [failing("Zeta"), workflow("Alpha")])]);
    const sorted = sortRunOverview(runOverview, "latest");
    expect(sorted).toBe(runOverview);
    expect(names(sorted)).toEqual(["Zeta", "Alpha"]);
  });

  it("sorts workflows and groups by name, case-insensitively, with the loose group following the same rule", () => {
    const runOverview = overview([
      group("Checkout", [workflow("zeta"), workflow("Beta")]),
      group("Catalog", [workflow("alpha")]),
      group("Not in a project", [workflow("Aardvark")]),
    ]);
    const sorted = sortRunOverview(runOverview, "name");
    expect(sorted.groups.map((entry) => entry.name ?? "Not in a project")).toEqual([
      "Not in a project",
      "Catalog",
      "Checkout",
    ]);
    expect(names(sorted)).toEqual(["Aardvark", "alpha", "Beta", "zeta"]);
  });

  it("sorts by the largest recent-minus-usual change, with null changes last, at workflow and group level", () => {
    const runOverview = overview([
      group("Checkout", [
        workflow("Unknown usual", { pace: { slower: true, usualMs: null, recentMs: 200 } }),
        slower("Small", 100, "2026-12-15T08:00:00.000Z"),
        workflow("Unknown recent", {
          lastRunAt: "2026-12-15T09:00:00.000Z",
          pace: { slower: true, usualMs: 1000, recentMs: null },
        }),
        slower("Big", 900, "2026-12-15T07:00:00.000Z"),
        slower("Negative", -200, "2026-12-15T06:00:00.000Z"),
      ]),
      group("Catalog", [slower("Medium", 400, "2026-12-15T05:00:00.000Z")]),
      group("Empty", []),
    ]);
    const sorted = sortRunOverview(runOverview, "slowestChange");
    expect(sorted.groups.map((entry) => entry.name)).toEqual(["Checkout", "Catalog", "Empty"]);
    expect(names(sorted)).toEqual([
      "Big",
      "Small",
      "Negative",
      "Unknown usual",
      "Unknown recent",
      "Medium",
    ]);
  });

  it("sorts failing first, then slower, then the rest, each band by latest run newest first", () => {
    const runOverview = overview([
      group("Checkout", [
        workflow("Rest new", { lastRunAt: "2026-12-15T12:00:00.000Z" }),
        slower("Slow older", 100, "2026-12-15T06:00:00.000Z"),
        failing("Fail older", "2026-12-15T07:00:00.000Z"),
        slower("Slow newer", 100, "2026-12-15T11:00:00.000Z"),
        failing("Fail newer", "2026-12-15T13:00:00.000Z"),
      ]),
      group("Catalog", [workflow("Rest never run", { lastRunAt: null })]),
      group("Not in a project", [failing("Loose fail", "2026-12-15T09:00:00.000Z")]),
    ]);
    const sorted = sortRunOverview(runOverview, "failingFirst");
    expect(sorted.groups.map((entry) => entry.name ?? "Not in a project")).toEqual([
      "Checkout",
      "Not in a project",
      "Catalog",
    ]);
    expect(names(sorted)).toEqual([
      "Fail newer",
      "Fail older",
      "Slow newer",
      "Slow older",
      "Rest new",
      "Loose fail",
      "Rest never run",
    ]);
  });

  it("does not mutate the overview it sorts", () => {
    const runOverview = overview([group("Checkout", [workflow("Zeta"), workflow("Alpha")])]);
    sortRunOverview(runOverview, "name");
    expect(names(runOverview)).toEqual(["Zeta", "Alpha"]);
  });
});
