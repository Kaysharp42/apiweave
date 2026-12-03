import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RunSummary } from "@shared/types/RunSummary";
import HistoryModal from "./HistoryModal";
import { apiweave } from "../utils/apiweaveClient";
import { downloadReport } from "../utils/downloadFile";

vi.mock("../utils/apiweaveClient", () => ({
  apiweave: {
    runs: {
      history: vi.fn(),
      delete: vi.fn(),
      clearHistory: vi.fn(),
      report: vi.fn(),
    },
  },
  onRunStarted: vi.fn(() => () => {}),
}));
vi.mock("../utils/downloadFile", () => ({ downloadReport: vi.fn() }));

function summary(
  runId: string,
  status: RunSummary["status"],
  createdAt: string,
): RunSummary {
  return {
    runId,
    workspaceId: "ws-1",
    workflowId: "wf-1",
    status,
    trigger: "manual",
    startedAt: null,
    completedAt: null,
    duration: null,
    failedNodes: [],
    failedNodeCount: 0,
    nodeCount: 0,
    iteration: null,
    resumeFromRunId: null,
    workflowRev: null,
    createdAt,
    updatedAt: createdAt,
  };
}

const runs = [
  summary("run-newer", "completed", "2026-09-16T10:00:00.000Z"),
  summary("run-from-call", "failed", "2026-09-16T09:00:00.000Z"),
];

describe("HistoryModal", () => {
  beforeEach(() => {
    // jsdom has no layout, so it implements no scrollIntoView.
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(apiweave.runs.history).mockReset();
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: runs,
      nextCursor: null,
    });
    vi.mocked(apiweave.runs.delete).mockResolvedValue(null);
  });

  it("exports a finished run's JUnit and HTML reports without opening the run", async () => {
    vi.mocked(apiweave.runs.report).mockImplementation(
      async (_ws, runId, format) => `${format}:${runId}`,
    );
    const onSelectRun = vi.fn();
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={() => {}}
        onSelectRun={onSelectRun}
      />,
    );

    await userEvent.click(
      await screen.findByRole("button", {
        name: "More actions for run run-newe",
      }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Export JUnit XML" }),
    );
    await waitFor(() =>
      expect(downloadReport).toHaveBeenCalledWith(
        "apiweave-run-run-newer",
        "junit",
        "junit:run-newer",
      ),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "More actions for run run-from" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Export HTML report" }),
    );
    await waitFor(() =>
      expect(downloadReport).toHaveBeenCalledWith(
        "apiweave-run-run-from-call",
        "html",
        "html:run-from-call",
      ),
    );
    expect(apiweave.runs.report).toHaveBeenCalledWith(
      "ws-1",
      "run-newer",
      "junit",
    );
    expect(onSelectRun).not.toHaveBeenCalled();
  });

  it("names a run's menu with the short id, like the rerun label", async () => {
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={() => {}}
        onSelectRun={() => {}}
      />,
    );

    expect(
      await screen.findByRole("button", {
        name: "More actions for run run-newe",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /More actions for run run-newer/ }),
    ).toBeNull();
  });

  it("reruns a failed run's failed branches, and marks a rerun with the run it reused", async () => {
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [
        {
          ...summary("run-rerun", "completed", "2026-09-16T11:00:00.000Z"),
          resumeFromRunId: "run-failed-1234",
        },
        {
          ...summary("run-failed-1234", "failed", "2026-09-16T10:00:00.000Z"),
          failedNodes: ["b"],
          failedNodeCount: 1,
        },
      ],
      nextCursor: null,
    });
    const onRerunFailed = vi.fn();
    const onClose = vi.fn();
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={onClose}
        onSelectRun={() => {}}
        onRerunFailed={onRerunFailed}
      />,
    );

    expect(await screen.findByText("Rerun of run-fail")).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: "Rerun the failed branches of run run-rerun",
      }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", {
        name: "Rerun the failed branches of run run-failed-1234",
      }),
    );
    expect(onRerunFailed).toHaveBeenCalledWith("run-failed-1234");
    expect(onClose).toHaveBeenCalled();
  });

  it("lists run summaries for the workflow", async () => {
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={() => {}}
        onSelectRun={() => {}}
      />,
    );

    await screen.findByText("Passed");
    expect(apiweave.runs.history).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: "ws-1", workflowId: "wf-1" }),
    );
  });

  it("marks and scrolls to the run a Call workflow node jumped here for", async () => {
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        highlightRunId="run-from-call"
        onClose={() => {}}
        onSelectRun={() => {}}
      />,
    );

    await screen.findByText("Linked run");
    const marked = document.querySelectorAll('[aria-current="true"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.textContent).toContain("Failed");
    expect(marked[0]?.textContent).toContain("Linked run");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("reports a failed load as an error, not as an empty history", async () => {
    vi.mocked(apiweave.runs.history).mockRejectedValue(new Error("boom"));
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={() => {}}
        onSelectRun={() => {}}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load run history.",
    );
    expect(screen.queryByText("No runs yet")).toBeNull();
    expect(screen.queryByText(/newest first/)).toBeNull();
  });

  it("marks nothing when opened by hand", async () => {
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={() => {}}
        onSelectRun={() => {}}
      />,
    );

    await screen.findByText("Passed");
    expect(document.querySelectorAll("[aria-current]")).toHaveLength(0);
  });

  it("deletes a run after confirmation and reloads the list", async () => {
    const onSelectRun = vi.fn();
    render(
      <HistoryModal
        workflowId="wf-1"
        workspaceId="ws-1"
        onClose={() => {}}
        onSelectRun={onSelectRun}
      />,
    );

    await userEvent.click(
      await screen.findByRole("button", {
        name: "More actions for run run-newe",
      }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Delete run…" }),
    );
    vi.mocked(apiweave.runs.history).mockResolvedValue({
      items: [runs[1]!],
      nextCursor: null,
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete" }),
    );

    await waitFor(() =>
      expect(apiweave.runs.delete).toHaveBeenCalledWith("ws-1", "run-newer"),
    );
    await waitFor(() => expect(screen.queryByText("Passed")).toBeNull());
    expect(onSelectRun).not.toHaveBeenCalled();
  });
});
