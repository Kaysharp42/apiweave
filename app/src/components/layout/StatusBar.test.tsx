import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { StatusBar } from "./StatusBar";
import { StatusBarGeometry } from "../../constants/CanvasChrome";
import type { FooterStatus, WorkspaceTab } from "../../types";

const view = vi.hoisted(() => ({
  run: null as FooterStatus | null,
  activeTab: undefined as WorkspaceTab | undefined,
}));

vi.mock("../../hooks/useFooterStatus", () => ({
  useFooterStatus: () => view.run,
}));

vi.mock("../../hooks/useWorkspaceTabs", () => ({
  useWorkspaceTabs: () => ({ activeTab: view.activeTab }),
}));

const TAB: WorkspaceTab = {
  id: "wf-a",
  workflowId: "wf-a",
  workspaceId: "ws-1",
  name: "Checkout",
  isDirty: false,
};

describe("StatusBar", () => {
  it("renders nothing without a run and without the canvas", () => {
    view.activeTab = TAB;
    view.run = null;

    const { container } = render(<StatusBar canvasVisible={false} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing over the canvas without a run or a workflow tab", () => {
    view.activeTab = undefined;
    view.run = null;

    const { container } = render(<StatusBar canvasVisible />);

    expect(container).toBeEmptyDOMElement();
  });

  it("reports the saved state with no controls of any kind", () => {
    view.activeTab = TAB;
    view.run = null;

    render(<StatusBar canvasVisible />);

    const save = screen.getByText("Saved");
    const bar = save.parentElement?.parentElement;
    expect(bar).not.toBeNull();
    expect(within(bar as HTMLElement).queryAllByRole("button")).toHaveLength(0);
    // The save text is not part of the run's live region.
    expect(within(screen.getByRole("status")).queryByText("Saved")).toBeNull();
  });

  it("reports unsaved changes and the last run's outcome on the canvas", () => {
    view.activeTab = { ...TAB, isDirty: true };
    view.run = { phase: "failed", label: "Last run failed", leftOutSteps: 0 };

    render(<StatusBar canvasVisible />);

    const live = screen.getByRole("status");
    expect(within(live).getByText("Last run failed").parentElement).toHaveClass(
      "text-status-error",
    );
    // The save state is plain text: only the run is announced.
    expect(within(live).queryByText("Unsaved changes")).toBeNull();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("shows only a running run, named, on a page route, where the tab is hidden", () => {
    view.activeTab = { ...TAB, isDirty: true };
    view.run = { phase: "running", label: "Running “Checkout”…", leftOutSteps: 0 };

    render(<StatusBar canvasVisible={false} />);

    expect(screen.getByText("Running “Checkout”…")).toBeInTheDocument();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("reports a save in flight above the dirty flag", () => {
    view.activeTab = { ...TAB, isDirty: true, saveState: "saving" };
    view.run = null;

    render(<StatusBar canvasVisible />);

    const text = screen.getByText("Saving…");
    expect(text.previousElementSibling).toHaveClass(
      "bg-text-muted",
      "animate-pulse",
      "motion-reduce:animate-none",
    );
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("reports a refused save above the dirty flag", () => {
    view.activeTab = { ...TAB, isDirty: true, saveState: "failed" };
    view.run = null;

    render(<StatusBar canvasVisible />);

    const text = screen.getByText("Save failed");
    expect(text.previousElementSibling).toHaveClass("bg-status-error");
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("still reports a failed save on a tab whose edits were already marked clean", () => {
    view.activeTab = { ...TAB, isDirty: false, saveState: "failed" };
    view.run = null;

    render(<StatusBar canvasVisible />);

    expect(screen.getByText("Save failed")).toBeInTheDocument();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });

  it("keeps the save report out of the run's live region", () => {
    view.activeTab = { ...TAB, isDirty: true, saveState: "failed" };
    view.run = { phase: "running", label: "Running…", leftOutSteps: 0 };

    render(<StatusBar canvasVisible />);

    const live = screen.getByRole("status");
    expect(within(live).queryByText("Save failed")).toBeNull();
    expect(screen.getByText("Save failed")).toBeInTheDocument();
  });

  it("paints a running phase amber, never blue", () => {
    view.activeTab = TAB;
    view.run = { phase: "running", label: "Running…", leftOutSteps: 0 };

    render(<StatusBar canvasVisible />);

    const phase = screen.getByText("Running…").parentElement;
    expect(phase).toHaveClass("text-status-running");
    expect(phase).not.toHaveClass("text-status-info");
  });

  it("paints a passed run with a left-out step as a warning, not green", () => {
    view.activeTab = TAB;
    view.run = {
      phase: "completed",
      label: "1 step not connected · Last run passed · 39ms",
      leftOutSteps: 1,
    };

    render(<StatusBar canvasVisible />);

    const text = screen.getByText("1 step not connected · Last run passed · 39ms");
    expect(text.parentElement).toHaveClass("text-status-warning");
    expect(text.parentElement).not.toHaveClass("text-status-success");
  });

  it("keeps a failed run red while it says a step was not connected", () => {
    view.activeTab = TAB;
    view.run = {
      phase: "failed",
      label: "Last run failed · 1 step not connected",
      leftOutSteps: 1,
    };

    render(<StatusBar canvasVisible />);

    const text = screen.getByText("Last run failed · 1 step not connected");
    expect(text.parentElement).toHaveClass("text-status-error");
    expect(text.parentElement).not.toHaveClass("text-status-warning");
  });

  it("keeps the same inset on both routes", () => {
    view.activeTab = TAB;
    view.run = { phase: "running", label: "Running…", leftOutSteps: 0 };

    const { rerender } = render(<StatusBar canvasVisible />);
    expect(screen.getByRole("status").parentElement).toHaveStyle({
      bottom: `${StatusBarGeometry.bottom}px`,
      height: `${StatusBarGeometry.height}px`,
    });

    rerender(<StatusBar canvasVisible={false} />);
    expect(screen.getByRole("status").parentElement).toHaveStyle({
      bottom: `${StatusBarGeometry.bottom}px`,
      height: `${StatusBarGeometry.height}px`,
    });
  });
});
