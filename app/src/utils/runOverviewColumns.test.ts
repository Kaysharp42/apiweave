import { describe, expect, it } from "vitest";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewMark } from "@shared/types/RunOverviewMark";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";
import { runOverviewColumns } from "./runOverviewColumns";

/** Every character is 8px, so a column's wanted width is its longest text. */
const measure = (text: string) => text.length * 8;

const passed: RunOverviewMark = {
  runId: "r1",
  projectRunId: null,
  status: "completed",
  at: "2026-12-15T10:00:00.000Z",
  durationMs: 100,
  environmentId: null,
  startedBy: { kind: "user" },
  failureMessage: null,
  workflowRev: 1,
  iterationCount: 1,
};

function workflow(name: string, ran: boolean): RunOverviewWorkflow {
  return {
    workflowId: name,
    name,
    lastRunAt: ran ? passed.at : null,
    marks: ran ? [passed, passed] : [],
    pace: { usualMs: ran ? 100 : null, recentMs: null, slower: false, slowerSince: null, failingSince: null, flips: 0, flaky: false },
  };
}

function overview(workflows: RunOverviewWorkflow[]): RunOverview {
  return {
    workspaceId: "ws",
    environmentId: null,
    runsPerWorkflow: 30,
    groups: [{ projectId: "p1", name: "Checkout", lastRunAt: null, marks: [], latestProjectRun: null, workflows }],
  };
}

describe("runOverviewColumns", () => {
  it("drops the strip, last-run, usual and change columns when nothing in the table fills them", () => {
    const columns = runOverviewColumns(overview([workflow("Draft", false)]), measure, "sans-serif");
    expect(columns).toMatchObject({ strip: false, lastRun: false, usual: false, change: false });
    expect(columns.narrow.split(" ").length).toBeLessThan(runOverviewColumns(overview([workflow("Draft", true)]), measure, "sans-serif").narrow.split(" ").length);
    expect(columns.wide).not.toContain("224px");
  });

  it("keeps a strip as wide as its slots, and lets the longer name claim more of the free space", () => {
    const short = runOverviewColumns(overview([workflow("Draft", true)]), measure, "sans-serif");
    const long = runOverviewColumns(overview([workflow("A workflow with a rather long name indeed", true)]), measure, "sans-serif");
    expect(short).toMatchObject({ strip: true, lastRun: true, usual: true, change: false });
    expect(short.wide).toContain("192px");
    const share = (template: string) => Number(/minmax\(\d+px, (\d+)fr\)/.exec(template)?.[1]);
    expect(share(long.wide)).toBeGreaterThan(share(short.wide));
  });
});
