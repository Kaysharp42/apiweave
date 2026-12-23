// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import type { Workflow } from "../../types/Workflow";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    projects: {
      list: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    workflows: {
      list: vi.fn(),
      create: vi.fn(),
      attachToCollection: vi.fn(),
    },
  },
}));

vi.mock("../../utils/apiweaveClient", () => ({
  apiweave: apiMock,
  agents: { isAvailable: () => false },
}));
vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws-1",
    workspaceSlug: "personal",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));
vi.mock("../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentWorkspace: {
      workspaceId: "ws-1",
      slug: "personal",
      name: "Personal",
    },
    currentOrg: { orgId: "org-1", slug: "personal", name: "Personal" },
    isLoading: false,
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { CollectionManager } from "../CollectionManager";

const project = {
  id: "p-1",
  collectionId: "p-1",
  name: "Shop API",
  description: "The storefront",
  color: "var(--aw-status-info)",
  workflowCount: 2,
  workflowOrder: [
    { workflowId: "wf-auth", order: 0, enabled: true, continueOnFail: true },
    { workflowId: "wf-pay", order: 1, enabled: true, continueOnFail: true },
  ],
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
    selectedEnvironmentId: null,
    nodeTemplates: [],
    rev: 1,
    createdAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-10-01T10:00:00.000Z",
  };
}

const auth = workflow("wf-auth", "Auth", "p-1");
const pay = workflow("wf-pay", "Pay", "p-1");
const billing = workflow("wf-billing", "Billing", null);

/** Opens the Manage workflows view and returns its order section. */
async function openManageWorkflows() {
  const user = userEvent.setup();
  render(<CollectionManager open={true} onClose={vi.fn()} />);
  await user.click(
    await screen.findByRole("button", { name: "Manage workflow order" }),
  );
  const orderSection = screen.getByRole("heading", {
    name: /Execution order/,
  }).parentElement;
  if (!orderSection) throw new Error("order section not rendered");
  return { user, orderSection };
}

beforeEach(() => {
  apiMock.projects.list.mockResolvedValue({ items: [project], total: 1 });
  apiMock.workflows.list.mockResolvedValue({
    items: [auth, pay, billing],
    total: 3,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CollectionManager — Remove", () => {
  it("unassigns the workflow through the unassign path, not just the local order", async () => {
    apiMock.workflows.attachToCollection.mockResolvedValue(
      workflow("wf-auth", "Auth", null),
    );
    const { user, orderSection } = await openManageWorkflows();
    expect(within(orderSection).getByText("Auth")).toBeInTheDocument();

    const removeButtons = within(orderSection).getAllByRole("button", {
      name: "Remove",
    });
    await user.click(removeButtons[0]!);

    await waitFor(() => {
      expect(apiMock.workflows.attachToCollection).toHaveBeenCalledWith(
        "ws-1",
        "wf-auth",
        null,
      );
    });
    // The row left the order...
    await waitFor(() => {
      expect(within(orderSection).queryByText("Auth")).not.toBeInTheDocument();
    });
    expect(within(orderSection).getByText("Pay")).toBeInTheDocument();
    // ...and the picker offers it again, because it is no longer a member.
    expect(screen.getByRole("option", { name: "Auth" })).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith(
      "Workflow removed from its project",
    );
  });

  it("keeps the row and says why when the unassign fails", async () => {
    apiMock.workflows.attachToCollection.mockRejectedValue(
      new Error("workflow locked"),
    );
    const { user, orderSection } = await openManageWorkflows();

    const removeButtons = within(orderSection).getAllByRole("button", {
      name: "Remove",
    });
    await user.click(removeButtons[0]!);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("workflow locked");
    });
    expect(within(orderSection).getByText("Auth")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Auth" })).not.toBeInTheDocument();
  });
});
