import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunOverviewWorkflow } from "@shared/types/RunOverviewWorkflow";

const { overviewMock, refresh } = vi.hoisted(() => ({
  overviewMock: vi.fn(),
  refresh: { current: null as null | ((changed: ReadonlySet<string> | null) => void | Promise<void>) },
}));

vi.mock("../utils/apiweaveClient", () => ({ apiweave: { runs: { overview: overviewMock } } }));
vi.mock("./useRunRefresh", () => ({
  useRunRefresh: (_workspaceId: string, reload: (changed: ReadonlySet<string> | null) => void | Promise<void>) => {
    refresh.current = reload;
  },
}));

import { useRunOverview } from "./useRunOverview";

const PACE = { usualMs: null, recentMs: null, slower: false, slowerSince: null, failingSince: null, flips: 0, flaky: false };

function workflow(workflowId: string, lastRunAt: string | null): RunOverviewWorkflow {
  return {
    workflowId,
    name: workflowId,
    lastRunAt,
    marks: lastRunAt === null ? [] : [{
      runId: `run-${workflowId}-${lastRunAt}`, projectRunId: null, status: "completed", trigger: "manual", at: lastRunAt, durationMs: 10,
      environmentId: "env-1", startedBy: null, failureMessage: null, workflowRev: 1, iterationCount: 1,
    }],
    pace: PACE,
  };
}

function overview(workflows: readonly RunOverviewWorkflow[], environmentId: string | null = "env-1"): RunOverview {
  return {
    workspaceId: "ws-1",
    environmentId,
    runsPerWorkflow: 30,
    groups: [{ projectId: null, name: null, lastRunAt: workflows[0]?.lastRunAt ?? null, marks: [], latestProjectRun: null, workflows: [...workflows] }],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const names = (state: { overview: RunOverview | null }) =>
  state.overview?.groups.flatMap((group) => group.workflows.map((item) => `${item.workflowId}@${item.lastRunAt}`));

const INITIAL = overview([workflow("wf-a", "2026-12-15T10:00:00.000Z"), workflow("wf-b", "2026-12-15T09:00:00.000Z"), workflow("wf-c", null)]);

async function loaded(environmentId: string | null | undefined = undefined) {
  overviewMock.mockResolvedValueOnce(INITIAL);
  const view = renderHook(({ env }) => useRunOverview("ws-1", env), { initialProps: { env: environmentId } });
  await waitFor(() => expect(view.result.current.overview).not.toBeNull());
  overviewMock.mockClear();
  return view;
}

beforeEach(() => {
  overviewMock.mockReset();
  refresh.current = null;
});

describe("useRunOverview", () => {
  it("reads only the named workflows, in the environment on screen, and merges them in place", async () => {
    const { result } = await loaded();
    const before = result.current.overview!.groups[0]!.workflows;
    overviewMock.mockResolvedValueOnce(overview([workflow("wf-b", "2026-12-15T11:00:00.000Z")]));

    await act(async () => void (await refresh.current?.(new Set(["wf-b"]))));

    // The default environment was resolved by the first read; the refresh names it rather than asking again.
    expect(overviewMock).toHaveBeenCalledWith({ workspaceId: "ws-1", environmentId: "env-1", workflowIds: ["wf-b"] });
    // wf-b ran last, so it moves to the top; the others are the very objects they were.
    expect(names(result.current)).toEqual(["wf-b@2026-12-15T11:00:00.000Z", "wf-a@2026-12-15T10:00:00.000Z", "wf-c@null"]);
    expect(result.current.overview!.groups[0]!.workflows[1]).toBe(before[0]);
    expect(result.current.overview!.groups[0]!.lastRunAt).toBe("2026-12-15T11:00:00.000Z");
  });

  it.each([
    ["an agent's write or a nameless project run", () => null],
    ["a workflow the overview does not hold", () => new Set(["wf-new"])],
    ["more workflows than a scoped read may name", () => new Set(Array.from({ length: 51 }, (_, index) => `wf-${index}`))],
  ])("reads the whole overview for %s", async (_label, scope) => {
    const { result } = await loaded(null);
    overviewMock.mockResolvedValueOnce(overview([workflow("wf-a", "2026-12-15T12:00:00.000Z")], null));

    await act(async () => void (await refresh.current?.(scope())));

    expect(overviewMock).toHaveBeenCalledTimes(1);
    expect(overviewMock).toHaveBeenCalledWith({ workspaceId: "ws-1", environmentId: null });
    expect(names(result.current)).toEqual(["wf-a@2026-12-15T12:00:00.000Z"]);
  });

  it("reads the whole overview when the answer lacks a workflow it was asked for", async () => {
    const { result } = await loaded();
    overviewMock.mockResolvedValueOnce(overview([])); // wf-b was deleted
    overviewMock.mockResolvedValueOnce(overview([workflow("wf-a", "2026-12-15T10:00:00.000Z")]));

    await act(async () => void (await refresh.current?.(new Set(["wf-b"]))));

    expect(overviewMock).toHaveBeenCalledTimes(2);
    expect(overviewMock).toHaveBeenLastCalledWith({ workspaceId: "ws-1" });
    expect(names(result.current)).toEqual(["wf-a@2026-12-15T10:00:00.000Z"]);
  });

  it("reads the whole overview for a new environment, and drops a scoped answer still in flight", async () => {
    const { result, rerender } = await loaded();
    const scoped = deferred<RunOverview>();
    overviewMock.mockReturnValueOnce(scoped.promise);
    let refreshing!: Promise<void | undefined>;
    act(() => void (refreshing = Promise.resolve(refresh.current?.(new Set(["wf-a"])))));

    const other = overview([workflow("wf-z", "2026-12-15T08:00:00.000Z")], "env-2");
    overviewMock.mockResolvedValueOnce(other);
    rerender({ env: "env-2" });
    await waitFor(() => expect(result.current.overview).toBe(other));

    // The old environment's answer arrives last and must not be merged over the new one.
    await act(async () => {
      scoped.resolve(overview([workflow("wf-a", "2026-12-15T13:00:00.000Z")]));
      await refreshing;
    });
    expect(result.current.overview).toBe(other);
  });

  it("answers a run event that arrives during a whole read with a whole read, and keeps only the newest", async () => {
    const { result } = await loaded();
    const stale = deferred<RunOverview>();
    overviewMock.mockReturnValueOnce(stale.promise);
    let whole!: Promise<void>;
    act(() => void (whole = result.current.reload()));

    const fresh = overview([workflow("wf-a", "2026-12-15T14:00:00.000Z")]);
    overviewMock.mockResolvedValueOnce(fresh);
    await act(async () => void (await refresh.current?.(new Set(["wf-a"]))));
    // Not a scoped read: that would be merged under an older whole read that then overwrites it.
    expect(overviewMock).toHaveBeenLastCalledWith({ workspaceId: "ws-1" });
    expect(result.current.overview).toBe(fresh);

    await act(async () => {
      stale.resolve(INITIAL);
      await whole;
    });
    expect(result.current.overview).toBe(fresh);
  });

  it("keeps the overview and says so when a scoped read fails, and reads the whole of it next", async () => {
    const { result } = await loaded();
    overviewMock.mockRejectedValueOnce(new Error("database is locked"));
    await act(async () => void (await refresh.current?.(new Set(["wf-a"]))));
    expect(result.current.error).toBe("database is locked");
    expect(names(result.current)).toHaveLength(3);

    overviewMock.mockResolvedValueOnce(INITIAL);
    await act(async () => void (await refresh.current?.(new Set(["wf-a"]))));
    expect(overviewMock).toHaveBeenLastCalledWith({ workspaceId: "ws-1" });
    expect(result.current.error).toBeNull();
  });
});
