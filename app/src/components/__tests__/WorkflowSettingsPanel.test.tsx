import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WorkflowSettingsPanel from "../WorkflowSettingsPanel";
import type { Project } from "../../types";

const projects = vi.hoisted(() => ({
  addWorkflow: vi.fn(async () => undefined),
  removeWorkflow: vi.fn(async () => undefined),
}));

const context = vi.hoisted(() => ({
  currentCollectionId: null as string | null,
  currentCollection: null as Project | null,
  setCurrentCollectionId: vi.fn(),
  refreshCollectionsAndWorkflows: vi.fn(),
}));

const shopApi = vi.hoisted((): Project => ({
  id: "project-1",
  collectionId: "project-1",
  name: "Shop API",
  workflowCount: 2,
  createdAt: "2026-11-30T11:00:00.000Z",
  updatedAt: "2026-11-30T11:00:00.000Z",
}));

vi.mock("../../contexts/WorkflowContext", () => ({
  useWorkflow: () => ({
    workflowId: "wf-1",
    collections: [shopApi],
    isLoadingCollections: false,
    currentCollectionId: context.currentCollectionId,
    currentCollection: context.currentCollection,
    setCurrentCollectionId: context.setCurrentCollectionId,
    refreshCollectionsAndWorkflows: context.refreshCollectionsAndWorkflows,
  }),
}));

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({ workspaceId: "ws-1" }),
}));

vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: { projects },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("WorkflowSettingsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    context.currentCollectionId = null;
    context.currentCollection = null;
  });

  it("assigns the workflow when a project is chosen", async () => {
    const user = userEvent.setup();
    render(<WorkflowSettingsPanel />);

    await user.click(
      screen.getByRole("button", { name: "Project: No project" }),
    );
    await user.click(screen.getByRole("option", { name: "Shop API" }));

    expect(projects.addWorkflow).toHaveBeenCalledWith(
      "ws-1",
      "project-1",
      "wf-1",
    );
    await vi.waitFor(() =>
      expect(context.setCurrentCollectionId).toHaveBeenCalledWith("project-1"),
    );
  });

  it("removes the workflow when No project is chosen", async () => {
    context.currentCollectionId = "project-1";
    context.currentCollection = shopApi;
    const user = userEvent.setup();
    render(<WorkflowSettingsPanel />);

    await user.click(
      screen.getByRole("button", { name: "Project: Shop API" }),
    );
    await user.click(screen.getByRole("option", { name: "No project" }));

    expect(projects.removeWorkflow).toHaveBeenCalledWith(
      "ws-1",
      "project-1",
      "wf-1",
    );
    await vi.waitFor(() =>
      expect(context.setCurrentCollectionId).toHaveBeenCalledWith(null),
    );
  });

  it("shows a stored assignment this workspace no longer lists as No project", () => {
    // The id is still on the workflow, but the project is gone from the menu;
    // the generic "Select" placeholder would read as an empty control.
    context.currentCollectionId = "deleted-project";
    context.currentCollection = null;
    render(<WorkflowSettingsPanel />);

    expect(
      screen.getByRole("button", { name: "Project: No project" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Select/ })).toBeNull();
  });

  it("blocks the control and spins while an assignment is in flight", async () => {
    let finishAssignment: () => void = () => {};
    projects.addWorkflow.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishAssignment = () => resolve(undefined);
        }),
    );
    const user = userEvent.setup();
    render(<WorkflowSettingsPanel />);

    await user.click(
      screen.getByRole("button", { name: "Project: No project" }),
    );
    await user.click(screen.getByRole("option", { name: "Shop API" }));

    const trigger = screen.getByRole("button", { name: "Project: No project" });
    expect(trigger).toHaveAttribute("aria-busy", "true");
    expect(trigger).toBeDisabled();

    finishAssignment();
    await vi.waitFor(() =>
      expect(context.setCurrentCollectionId).toHaveBeenCalledWith("project-1"),
    );
  });
});
