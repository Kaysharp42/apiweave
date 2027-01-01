import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run as SharedRun } from "@shared/types/Run";
import { RunTimeline } from "../RunTimeline";

function timelineRun(overrides: Partial<SharedRun> = {}): SharedRun {
  return {
    runId: "run-1",
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status: "completed",
    trigger: "manual",
    variables: {},
    results: [
      {
        nodeId: "node-1",
        status: "passed",
        duration: 100,
        startedAt: "2026-09-16T10:00:00.000Z",
        completedAt: "2026-09-16T10:00:00.100Z",
      },
      {
        nodeId: "node-2",
        status: "failed",
        duration: 200,
        startedAt: "2026-09-16T10:00:00.100Z",
        completedAt: "2026-09-16T10:00:00.300Z",
      },
    ],
    nodeStatuses: {},
    rev: 1,
    createdAt: "2026-09-16T10:00:00.000Z",
    updatedAt: "2026-09-16T10:00:00.000Z",
    startedAt: "2026-09-16T10:00:00.000Z",
    duration: 300,
    resolvedSecrets: [],
    ...overrides,
  };
}

describe("RunTimeline", () => {
  it("calls onRowSelect when a row is selected, not when it is deselected", async () => {
    const onRowSelect = vi.fn();
    render(
      <RunTimeline
        run={timelineRun()}
        loading={false}
        error={null}
        nodeLabels={{ "node-1": "Fetch user" }}
        onRowSelect={onRowSelect}
      />,
    );

    const row = screen.getByRole("button", { name: /Fetch user/ });
    await userEvent.click(row);
    expect(onRowSelect).toHaveBeenCalledTimes(1);
    expect(onRowSelect).toHaveBeenCalledWith("node-1");
    expect(row).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(row);
    expect(onRowSelect).toHaveBeenCalledTimes(1);
    expect(row).toHaveAttribute("aria-pressed", "false");
  });

  it("says in words how long a passed step usually takes, beside its own time", () => {
    render(
      <RunTimeline
        run={timelineRun()}
        loading={false}
        error={null}
        nodeLabels={{}}
        usualMs={{ "node-1": 80, "node-2": 150 }}
      />,
    );
    // The failed step's usual time is no yardstick for a step that stopped early.
    expect(screen.getByText("usually 80ms")).toBeInTheDocument();
    expect(screen.queryByText("usually 150ms")).not.toBeInTheDocument();
  });

  it("opens a selected row's details card", async () => {
    render(
      <RunTimeline
        run={timelineRun()}
        loading={false}
        error={null}
        nodeLabels={{ "node-1": "Fetch user" }}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Fetch user/ }));
    // The figures and the selected card each have a Duration label.
    expect(screen.getAllByText("Duration").length).toBeGreaterThan(1);
    expect(screen.getAllByText("100ms").length).toBeGreaterThan(0);
  });

  it("lays the waterfall out in two lines under 480px, and one line above", () => {
    render(<RunTimeline run={timelineRun()} loading={false} error={null} />);

    const waterfall = screen.getByText("Waterfall").closest(".\\@container");
    expect(waterfall).not.toBeNull();

    const row = screen.getByRole("button", { name: /node-1/ });
    expect(row).toHaveClass("flex-col");
    expect(row).toHaveClass("@[480px]:flex-row");
    expect(row).toHaveClass("@[480px]:items-center");

    // The first line holds name, duration and status; the track follows it.
    const line = row.firstElementChild;
    expect(line).toHaveClass("flex");
    expect(line).toHaveClass("@[480px]:contents");
    expect(line?.querySelector(".text-2xs")).toHaveClass(
      "@[480px]:order-last",
    );
    const track = row.querySelector(".relative");
    expect(track).toHaveClass("h-2");
    expect(track).toHaveClass("@[480px]:order-3");
    expect(track).toHaveClass("@[480px]:h-3");
  });

  it("offers a retry on a failed load", async () => {
    const onRetry = vi.fn();
    render(
      <RunTimeline
        run={null}
        loading={false}
        error="Failed to load run"
        onRetry={onRetry}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("waits for the first node on a live run with no results", () => {
    render(
      <RunTimeline
        run={timelineRun({
          status: "running",
          results: [],
          duration: null,
        })}
        loading={false}
        error={null}
      />,
    );

    expect(
      screen.getByText("Waiting for the first node to finish…"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No execution data")).toBeNull();
  });

  it("shows a run's error instead of the no-results copy, as wrapped text, for any run", () => {
    const error = "Not run: what this workflow sends <b>changed</b>, and https://a-very-long-host.example.test/callback";
    render(
      <RunTimeline
        run={timelineRun({ trigger: "manual", status: "failed", results: [], duration: 4, error })}
        loading={false}
        error={null}
      />,
    );

    expect(screen.queryByText("No execution data")).toBeNull();
    const notice = screen.getByRole("alert");
    expect(notice).toHaveTextContent(error);
    expect(notice.querySelector("b")).toBeNull();
    expect(screen.getByText(error)).toHaveClass("wrap-anywhere");
  });

  it("keeps the no-results copy for a finished run", () => {
    render(
      <RunTimeline
        run={timelineRun({ results: [], duration: 0 })}
        loading={false}
        error={null}
      />,
    );

    expect(screen.getByText("No execution data")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for the first node to finish…")).toBeNull();
  });

  it("shows the run's figures, and a dash for an unfinished duration", () => {
    render(
      <RunTimeline
        run={timelineRun({ status: "running", duration: null })}
        loading={false}
        error={null}
      />,
    );

    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Nodes")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    // The failed node's badge and the figure's label share the word.
    expect(screen.getAllByText("Failed").length).toBeGreaterThan(1);
  });
});
