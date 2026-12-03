import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Run as SharedRun } from "@shared/types/Run";
import { RunTimelinePanel } from "../RunTimelinePanel";
import { apiweave } from "../../../utils/apiweaveClient";

vi.mock("../../../utils/apiweaveClient", () => ({
  apiweave: { runs: { get: vi.fn() } },
  onRunProgress: vi.fn(() => () => {}),
  IpcError: class IpcError extends Error {},
}));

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
        status: "passed",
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

describe("RunTimelinePanel", () => {
  beforeEach(() => {
    vi.mocked(apiweave.runs.get).mockReset();
  });

  it("shows a node's label, falling back to the node id when the node is gone", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      timelineRun() as never,
    );
    render(
      <RunTimelinePanel
        isOpen
        onClose={vi.fn()}
        workspaceId="ws-1"
        runId="run-1"
        nodeLabels={{ "node-1": "Fetch user" }}
      />,
    );

    const labelled = await screen.findByText("Fetch user");
    expect(labelled).toHaveAttribute("title", "node-1");

    const fallback = screen.getByText("node-2");
    expect(fallback).toHaveClass("font-mono");
    expect(fallback).toHaveAttribute("title", "node-2");
  });

  it("renders a running node with the running badge and bar", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      timelineRun({
        status: "running",
        duration: null,
        results: [
          {
            nodeId: "node-1",
            status: "running",
            duration: 100,
            startedAt: "2026-09-16T10:00:00.000Z",
          },
        ],
      }) as never,
    );
    render(
      <RunTimelinePanel
        isOpen
        onClose={vi.fn()}
        workspaceId="ws-1"
        runId="run-1"
        nodeLabels={{ "node-1": "Fetch user" }}
      />,
    );

    // The header badge and the row badge both read the shared running label;
    // running is amber, not info blue.
    expect(await screen.findAllByText("Running")).toHaveLength(2);
    // No duration yet: a dash, not "0ms", which would read as finished.
    expect(screen.getByText("—")).toBeInTheDocument();
    const row = screen.getByRole("button", { name: /Fetch user/ });
    const bar = row.querySelector(".relative > div");
    expect(bar).toHaveClass("bg-status-running/70");
  });

  it("reads the run's finished status as Passed", async () => {
    vi.mocked(apiweave.runs.get).mockResolvedValue(
      timelineRun({
        results: [
          {
            nodeId: "node-1",
            status: "failed",
            duration: 100,
            startedAt: "2026-09-16T10:00:00.000Z",
          },
        ],
      }) as never,
    );
    render(
      <RunTimelinePanel
        isOpen
        onClose={vi.fn()}
        workspaceId="ws-1"
        runId="run-1"
      />,
    );

    // Only the header carries "Passed"; the row is the failed node.
    expect(await screen.findByText("Passed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /node-1/ })).toHaveTextContent(
      "Failed",
    );
  });
});
