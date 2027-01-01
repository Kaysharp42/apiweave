import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import CallWorkflowNode from "./CallWorkflowNode";
import useSidebarStore from "../../stores/SidebarStore";
import useCanvasStore from "../../stores/CanvasStore";
import useTabStore from "../../stores/TabStore";
import { apiweave } from "../../utils/apiweaveClient";

vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: { workflows: { get: vi.fn() } },
}));

describe("CallWorkflowNode", () => {
  beforeEach(() => {
    useSidebarStore.setState({ activeWorkspaceId: "workspace-1" });
    useCanvasStore.setState({ pendingRun: null });
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  });

  it("shows a configured target workflow name instead of its internal reference", () => {
    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            label: "Call login",
            config: {
              targetWorkflowId: "01MY_TARGET_WORKFLOW",
              targetWorkflowName: "Log in",
            },
          }}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByText("calls")).toBeTruthy();
    expect(screen.getByText("Log in")).toBeTruthy();
    expect(screen.queryByText("01MY_TARGET_WORKFLOW")).toBeNull();
  });

  it("jumps to the target workflow and asks it to open the call's run on the target canvas", async () => {
    vi.mocked(apiweave.workflows.get).mockResolvedValue({
      workflowId: "01MY_TARGET_WORKFLOW",
      workspaceId: "workspace-1",
      name: "Log in",
    } as Awaited<ReturnType<typeof apiweave.workflows.get>>);

    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            config: {
              targetWorkflowId: "01MY_TARGET_WORKFLOW",
              targetWorkflowName: "Log in",
            },
            executionStatus: "error",
            executionResult: {
              error: 'Sub-workflow Log in failed at "Fill password": Status 404',
              subWorkflow: {
                workflowId: "01MY_TARGET_WORKFLOW",
                runId: "01CHILD_RUN",
                status: "failed",
                nodeCount: 2,
                failedNodeCount: 1,
                outputVariableNames: [],
              },
            },
          }}
        />
      </ReactFlowProvider>,
    );

    fireEvent.click(screen.getByTitle("Show settings here"));
    // The failure text travels as the node result's `error`, and the summary
    // shows it: which step inside the callee broke.
    expect(screen.getByText('Sub-workflow Log in failed at "Fill password": Status 404')).toBeTruthy();
    fireEvent.click(screen.getByText("Open this run in the target workflow"));

    // The request is parked before the tab opens — the target canvas reads it
    // on mount, which happens only once its tab is active.
    expect(useCanvasStore.getState().pendingRun).toEqual({
      workflowId: "01MY_TARGET_WORKFLOW",
      runId: "01CHILD_RUN",
    });
    await waitFor(() =>
      expect(
        useTabStore.getState().tabs.map((tab) => tab.workflowId),
      ).toEqual(["01MY_TARGET_WORKFLOW"]),
    );
  });

  it("says a failed call once: the reason in the body, the counts in the run strip", () => {
    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            config: {
              targetWorkflowId: "01MY_TARGET_WORKFLOW",
              targetWorkflowName: "Log in",
            },
            executionStatus: "error",
            executionResult: {
              error: 'Sub-workflow Log in failed at "Fill password": Status 404',
              subWorkflow: {
                workflowId: "01MY_TARGET_WORKFLOW",
                status: "failed",
                nodeCount: 12,
                failedNodeCount: 1,
                outputVariableNames: [],
              },
            },
          }}
        />
      </ReactFlowProvider>,
    );

    fireEvent.click(screen.getByTitle("Show settings here"));
    expect(
      screen.getByText('Sub-workflow Log in failed at "Fill password": Status 404'),
    ).toBeTruthy();
    // The strip already reports "12 nodes · 1 failed"; the body must not repeat
    // the same count as a second sentence.
    expect(screen.queryByText("12 nodes, 1 failed")).toBeNull();
    // The counts are the result line; no metrics row repeats them beside a
    // duration the runner never reports.
    expect(screen.queryByRole("group", { name: "Node metrics" })).toBeNull();
  });

  it("gives the reason when a call fails before the child runs", () => {
    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            config: {
              targetWorkflowId: "01MY_TARGET_WORKFLOW",
              targetWorkflowName: "Log in",
            },
            executionStatus: "error",
            executionResult: { error: "Input mapping: variable token not found" },
          }}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByText("failed")).toBeTruthy();
    expect(
      screen.getByText("Input mapping: variable token not found"),
    ).toBeTruthy();
    expect(screen.queryByText("calls")).toBeNull();
  });

  it("offers no jump for a call that produced no run of its own", () => {
    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            config: {
              targetWorkflowId: "01MY_TARGET_WORKFLOW",
              targetWorkflowName: "Log in",
            },
            executionResult: {
              message: "Sub-workflow Log in completed",
              subWorkflow: {
                workflowId: "01MY_TARGET_WORKFLOW",
                status: "passed",
                nodeCount: 2,
                failedNodeCount: 0,
                outputVariableNames: [],
              },
            },
          }}
        />
      </ReactFlowProvider>,
    );

    fireEvent.click(screen.getByTitle("Show settings here"));
    expect(screen.queryByText("Open this run in the target workflow")).toBeNull();
  });

  it("resolves a missing target name without exposing the target reference", async () => {
    vi.mocked(apiweave.workflows.get).mockResolvedValueOnce({
      name: "Log in",
    } as Awaited<ReturnType<typeof apiweave.workflows.get>>);

    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            config: { targetWorkflowId: "01MY_TARGET_WORKFLOW" },
          }}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByText("loading target workflow")).toBeTruthy();
    expect(await screen.findByText("Log in")).toBeTruthy();
    expect(screen.queryByText("01MY_TARGET_WORKFLOW")).toBeNull();
  });

  it.each([
    [1, "1 warning", "1 step passed with a warning."],
    [2, "2 warnings", "2 steps passed with warnings."],
  ])("says on a passed call that steps inside it passed with warnings (%i)", (warningCount, short, line) => {
    render(
      <ReactFlowProvider>
        <CallWorkflowNode
          id="call-1"
          data={{
            config: { targetWorkflowId: "wf", targetWorkflowName: "Log in" },
            executionStatus: "success",
            executionResult: {
              subWorkflow: {
                workflowId: "wf",
                status: "passed",
                nodeCount: 2,
                failedNodeCount: 0,
                outputVariableNames: [],
                warningCount,
                workflowName: "Log in",
              },
            },
          }}
        />
      </ReactFlowProvider>,
    );

    expect(screen.getByText(short)).toBeTruthy();
    fireEvent.click(screen.getByTitle("Show settings here"));
    expect(screen.getByText(`Sub-workflow Log in: ${line}`)).toBeTruthy();
  });
});
