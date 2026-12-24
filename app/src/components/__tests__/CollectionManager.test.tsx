// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { Workflow } from "@shared/types/Workflow";

/**
 * The dialog's "Add more workflows" picker must do what the sidebar's Assign
 * control does — write membership (`projects.addWorkflow`) — before it saves
 * the order. Order alone never puts a workflow in the project: `planProjectRun`
 * reads members from `listByCollection`, so an order-only row is a workflow
 * that shows in the dialog and never runs.
 */

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    projects: {
      list: vi.fn(),
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      addWorkflow: vi.fn(),
    },
    workflows: { list: vi.fn(), create: vi.fn() },
  },
}));

vi.mock("../../utils/apiweaveClient", () => ({ apiweave: apiMock }));
vi.mock("../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: {
      workspaceId: "ws-1",
      slug: "personal",
      name: "Personal",
    },
    currentOrg: null,
    isLoading: false,
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
// The project row's agent launcher talks to the privileged agents bridge,
// which is not this dialog's subject.
vi.mock("../organisms/AgentLaunchButton", () => ({
  AgentLaunchButton: () => null,
}));

import { CollectionManager } from "../CollectionManager";
import { unappliedIn } from "../../stores/unappliedChanges";

const project = {
  id: "p-1",
  collectionId: "p-1",
  name: "Shop API",
  description: "",
  workflowCount: 0,
  workflowOrder: [] as {
    workflowId: string;
    order: number;
    enabled: boolean;
    continueOnFail: boolean;
  }[],
  createdAt: "2026-10-01T10:00:00.000Z",
  updatedAt: "2026-10-01T10:00:00.000Z",
};

function workflow(
  workflowId: string,
  name: string,
  collectionId: string | null,
): Workflow {
  return {
    workflowId,
    workspaceId: "ws-1",
    name,
    description: null,
    nodes: [],
    edges: [],
    variables: {},
    tags: [],
    collectionId,
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-10-01T10:00:00.000Z",
  };
}

const looseBilling = workflow("wf-billing", "Billing", null);
const otherProjectOrders = workflow("wf-orders", "Orders", "p-2");

beforeEach(() => {
  apiMock.projects.list.mockResolvedValue({ items: [project], total: 1 });
  apiMock.projects.update.mockResolvedValue(project);
  apiMock.workflows.list.mockResolvedValue({
    items: [looseBilling, otherProjectOrders],
    total: 2,
  });
  apiMock.projects.addWorkflow.mockImplementation(
    async (_workspaceId: string, collectionId: string, workflowId: string) => ({
      ...(workflowId === looseBilling.workflowId
        ? looseBilling
        : otherProjectOrders),
      collectionId,
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function openWorkflowOrder(): Promise<void> {
  const user = userEvent.setup();
  render(<CollectionManager open onClose={() => undefined} />);
  await user.click(
    await screen.findByRole("button", { name: "Manage workflow order" }),
  );
}

describe("CollectionManager — editing a project", () => {
  it("counts the form as unsaved, and does not save over a project that changed", async () => {
    const user = userEvent.setup();
    render(<CollectionManager open onClose={() => undefined} />);
    await user.click(await screen.findByRole("button", { name: "Edit project" }));
    expect(unappliedIn("ws-1")).toHaveLength(0);
    await user.type(screen.getByDisplayValue("Shop API"), " two");
    expect(unappliedIn("ws-1")).toHaveLength(1);

    apiMock.projects.list.mockResolvedValue({
      items: [{ ...project, description: "From main" }],
      total: 1,
    });
    await user.click(screen.getByRole("button", { name: /save|update/i }));

    expect(
      await screen.findByText(/changed since you opened it, so nothing was saved/),
    ).toBeInTheDocument();
    expect(apiMock.projects.update).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("Shop API two")).toBeInTheDocument();
  });
});

describe("CollectionManager — Add more workflows", () => {
  it("assigns a picked workflow to the project before the order is saved", async () => {
    const user = userEvent.setup();
    await openWorkflowOrder();

    await user.selectOptions(screen.getByRole("combobox"), "wf-billing");

    await waitFor(() => {
      expect(apiMock.projects.addWorkflow).toHaveBeenCalledWith(
        "ws-1",
        "p-1",
        "wf-billing",
      );
    });
    // The workflow is in the execution list only after membership was written.
    expect(await screen.findByText("Billing")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save order" }));

    await waitFor(() => {
      expect(apiMock.projects.update).toHaveBeenCalledWith("ws-1", "p-1", {
        workflowOrder: [
          {
            workflowId: "wf-billing",
            order: 0,
            enabled: true,
            continueOnFail: true,
          },
        ],
      });
    });
    expect(apiMock.projects.addWorkflow.mock.invocationCallOrder[0]).toBeLessThan(
      apiMock.projects.update.mock.invocationCallOrder[0]!,
    );
  });

  it("moves a workflow that belongs to another project, as Assign does", async () => {
    const user = userEvent.setup();
    await openWorkflowOrder();

    // Assign's own picker lists workflows of other projects too, and
    // `CollectionService.addWorkflow` reassigns rather than refusing.
    await user.selectOptions(screen.getByRole("combobox"), "wf-orders");

    await waitFor(() => {
      expect(apiMock.projects.addWorkflow).toHaveBeenCalledWith(
        "ws-1",
        "p-1",
        "wf-orders",
      );
    });
    expect(await screen.findByText("Orders")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps a workflow that could not be assigned out of the saved order", async () => {
    apiMock.projects.addWorkflow.mockRejectedValueOnce(
      new Error("workflow not found"),
    );
    const user = userEvent.setup();
    await openWorkflowOrder();

    await user.selectOptions(screen.getByRole("combobox"), "wf-billing");

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "workflow not found",
      );
    });
    // The picker keeps offering it, because no membership was written.
    expect(screen.getByRole("option", { name: "Billing" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save order" }));
    await waitFor(() => {
      expect(apiMock.projects.update).toHaveBeenCalledWith("ws-1", "p-1", {
        workflowOrder: [],
      });
    });
  });
});
