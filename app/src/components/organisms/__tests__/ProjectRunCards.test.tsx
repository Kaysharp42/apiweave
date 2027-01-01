// @vitest-environment jsdom
import "../../../__tests__/setup";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { ProjectRunState } from "../../../types";
import { ProjectRunCards } from "../ProjectRunCards";

function projectRun(overrides: Partial<ProjectRun> = {}): ProjectRun {
  return {
    projectRunId: "pr-1",
    projectId: "p-1",
    workspaceId: "ws-1",
    environmentId: "env-staging",
    trigger: "manual",
    status: "running",
    startedAt: "2026-10-07T10:00:00.000Z",
    finishedAt: null,
    items: [
      { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "run-auth", status: "running", durationMs: null },
      { workflowId: "wf-pay", workflowName: "Pay", continueOnFail: false, runId: null, status: "pending", durationMs: null },
    ],
    ...overrides,
  };
}

function runState(overrides: Partial<ProjectRunState> = {}): ProjectRunState {
  const selected = overrides.selected ?? projectRun();
  return {
    environments: [],
    environmentId: "env-staging",
    setEnvironmentId: vi.fn(),
    runs: [selected],
    selected,
    selectRun: vi.fn(),
    isStarting: false,
    isRunning: selected.status === "running",
    waitingFor: null,
    startRun: vi.fn(),
    cancelRun: vi.fn(),
    exportReport: vi.fn(),
    environmentName: (environmentId) =>
      environmentId === "env-staging" ? "staging" : "No environment",
    ...overrides,
  };
}

afterEach(cleanup);

describe("ProjectRunCards", () => {
  it("plays a finished run and exports its report, and offers neither while it runs", async () => {
    const finished = projectRun({ status: "failed" });
    const state = runState({ selected: finished, runs: [finished] });
    const onWatch = vi.fn();
    const { rerender } = render(
      <ProjectRunCards run={state} onOpenRun={vi.fn()} onWatch={onWatch} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Watch" }));
    expect(onWatch).toHaveBeenCalledWith("pr-1");

    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "JUnit XML" }),
    );
    expect(state.exportReport).toHaveBeenCalledWith("pr-1", "junit");

    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "HTML report" }),
    );
    expect(state.exportReport).toHaveBeenCalledWith("pr-1", "html");

    const running = projectRun({ status: "running" });
    rerender(
      <ProjectRunCards
        run={runState({ selected: running, runs: [running] })}
        onOpenRun={vi.fn()}
        onWatch={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Watch" })).toBeNull();
  });

  it("shows the latest run's figures and one row per workflow, opening only a run that exists", async () => {
    const onOpenRun = vi.fn();
    const finished = projectRun({
      status: "completed",
      finishedAt: "2026-10-07T10:00:01.500Z",
      items: [
        { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "run-auth", status: "completed", durationMs: 1200 },
        { workflowId: "wf-pay", workflowName: "Pay", continueOnFail: false, runId: null, status: "pending", durationMs: null },
      ],
    });
    render(
      <ProjectRunCards
        run={runState({ selected: finished, runs: [finished] })}
        onOpenRun={onOpenRun}
        onWatch={vi.fn()}
      />,
    );

    expect(screen.getByRole("heading", { name: "Latest run" })).toBeInTheDocument();
    expect(screen.getByText("Workflows")).toBeInTheDocument();
    expect(screen.getByText("Duration")).toBeInTheDocument();

    const list = screen.getByRole("list", {
      name: "Workflows in this project run",
    });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Auth")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("1.2s")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Pay")).toBeInTheDocument();

    // Only a workflow that actually ran has a run to open.
    const openButtons = within(list).getAllByRole("button", { name: "Open run" });
    expect(openButtons).toHaveLength(1);
    await userEvent.click(openButtons[0]!);
    expect(onOpenRun).toHaveBeenCalledWith("wf-auth", "run-auth");
  });

  it("says Schedule beside the time of a scheduled run and in the run history", () => {
    const scheduled = projectRun({
      trigger: "schedule",
      status: "completed",
      finishedAt: "2026-10-07T10:00:01.000Z",
    });
    const manual = projectRun({
      projectRunId: "pr-0",
      status: "cancelled",
      finishedAt: "2026-10-07T09:00:01.000Z",
      items: [
        { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "run-old", status: "cancelled", durationMs: 5 },
      ],
    });
    const { rerender } = render(
      <ProjectRunCards
        run={runState({ selected: scheduled, runs: [scheduled] })}
        onOpenRun={vi.fn()}
        onWatch={vi.fn()}
      />,
    );
    expect(screen.getByText(/staging · Schedule/)).toBeInTheDocument();

    rerender(
      <ProjectRunCards
        run={runState({ selected: scheduled, runs: [scheduled, manual] })}
        onOpenRun={vi.fn()}
        onWatch={vi.fn()}
      />,
    );
    const history = screen.getByRole("list", { name: "Project runs" });
    const rows = within(history).getAllByRole("listitem");
    expect(within(rows[0]!).getByText(/Schedule/)).toBeInTheDocument();
    expect(within(rows[1]!).queryByText(/Schedule/)).not.toBeInTheDocument();
  });

  it("cancels the shown run while it runs, and lists earlier runs to switch between", async () => {
    const running = projectRun({
      items: [
        { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "run-auth", status: "running", durationMs: null },
      ],
    });
    const earlier = projectRun({
      projectRunId: "pr-0",
      status: "cancelled",
      environmentId: null,
      finishedAt: "2026-10-07T09:00:01.000Z",
      items: [
        { workflowId: "wf-auth", workflowName: "Auth", continueOnFail: true, runId: "run-old", status: "cancelled", durationMs: 5 },
      ],
    });
    const state = runState({ selected: running, runs: [running, earlier] });
    render(<ProjectRunCards run={state} onOpenRun={vi.fn()} onWatch={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(state.cancelRun).toHaveBeenCalledWith("pr-1");

    const history = screen.getByRole("list", { name: "Project runs" });
    const rows = within(history).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]!).getByRole("button", { current: true }),
    ).toBeInTheDocument();
    await userEvent.click(within(rows[1]!).getByRole("button"));
    expect(state.selectRun).toHaveBeenCalledWith("pr-0");

    // One run is not a history.
    cleanup();
    render(
      <ProjectRunCards
        run={runState({ selected: running, runs: [running] })}
        onOpenRun={vi.fn()}
        onWatch={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("heading", { name: "Run history" }),
    ).toBeNull();
  });
});
