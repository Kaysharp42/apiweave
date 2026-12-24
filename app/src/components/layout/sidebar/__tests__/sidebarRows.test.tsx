import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectItem } from "../ProjectItem";
import { WorkflowItem } from "../WorkflowItem";
import { WorkflowItemBadges } from "../WorkflowItemBadges";
import { projectRowMenuItems, workflowRowMenuItems } from "../rowContextMenus";
import type {
  Project,
  ProjectItemProps,
  WorkflowListItem,
  WorkflowRowLabels,
} from "../../../../types";

// jsdom has no ResizeObserver, and the anchored Headless UI menu observes its
// anchor while open.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

vi.mock("@/components/organisms/AgentLaunchButton", () => ({
  AgentLaunchButton: () => <span data-testid="agent-launch" />,
}));

const noop = (): void => undefined;

const PROJECT: Project = {
  id: "project-row",
  collectionId: "project-row",
  name: "Checkout",
  workflowCount: 0,
  createdAt: "2026-07-20T00:00:00.000Z",
  updatedAt: "2026-07-20T00:00:00.000Z",
};

const WORKFLOW: WorkflowListItem = {
  workflowId: "workflow-row",
  workspaceId: "workspace-1",
  name: "Place order",
  description: null,
  collectionId: null,
  selectedEnvironmentId: null,
  rev: 0,
  nodeCount: 4,
  callTargetIds: [],
};

const LOOSE_WORKFLOW: WorkflowListItem = {
  ...WORKFLOW,
  workflowId: "workflow-loose",
  name: "Review order",
  collectionId: null,
};

const LABELS: WorkflowRowLabels = {
  name: "Place order",
  environment: null,
};

function renderProjectItem(
  workflows: WorkflowListItem[] = [],
  handlers: Partial<
    Pick<ProjectItemProps, "onOpenProject" | "onExportProject" | "onToggle">
  > = {},
  project: Project = PROJECT,
): void {
  render(
    <ProjectItem
      project={project}
      isExpanded
      workflows={workflows}
      environments={[]}
      selectedWorkflowId={null}
      onToggle={handlers.onToggle ?? noop}
      onOpenProject={handlers.onOpenProject ?? noop}
      onWorkflowClick={noop}
      onExportProject={handlers.onExportProject ?? noop}
      onDeleteProject={noop}
      onRenameProject={noop}
      onMoveProjectToWorkspace={noop}
      onExportWorkflow={noop}
      onDeleteWorkflow={noop}
      onRenameWorkflow={noop}
      onDuplicateWorkflow={noop}
      onMoveWorkflowToProject={noop}
      onMoveWorkflowToWorkspace={noop}
      onAddWorkflowToProject={noop}
      onAssignWorkflowToProject={noop}
    />,
  );
}

function renderWorkflowItem(
  isActive = false,
  onDuplicateWorkflow: (workflow: WorkflowListItem) => void = noop,
): void {
  render(
    <WorkflowItem
      workflow={WORKFLOW}
      isActive={isActive}
      environments={[]}
      onWorkflowClick={noop}
      onExportWorkflow={noop}
      onDeleteWorkflow={noop}
      onRenameWorkflow={noop}
      onDuplicateWorkflow={onDuplicateWorkflow}
      onMoveWorkflowToProject={noop}
      onMoveWorkflowToWorkspace={noop}
    />,
  );
}

describe("sidebar row context menus", () => {
  it("ends each menu with a separated destructive delete", () => {
    const workflowItems = workflowRowMenuItems(WORKFLOW, {
      onRenameWorkflow: noop,
      onDuplicateWorkflow: noop,
      onMoveWorkflowToProject: noop,
      onMoveWorkflowToWorkspace: noop,
      onExportWorkflow: noop,
      onDeleteWorkflow: noop,
    });
    const projectItems = projectRowMenuItems(PROJECT, PROJECT.collectionId, {
      onOpenProject: noop,
      onRenameProject: noop,
      onMoveProjectToWorkspace: noop,
      onAddWorkflowToProject: noop,
      onExportProject: noop,
      onDeleteProject: noop,
    });

    expect(workflowItems.at(-1)).toMatchObject({
      label: "Delete workflow…",
      destructive: true,
      separated: true,
    });
    expect(projectItems.at(-1)).toMatchObject({
      label: "Delete project…",
      destructive: true,
      separated: true,
    });
  });
});

describe("workflow row badges", () => {
  it("shows the row's node count", () => {
    renderWorkflowItem();
    expect(screen.getByText("4 nodes")).toBeInTheDocument();
  });
});

describe("workflow row Duplicate action", () => {
  it("sits after Rename, labelled without an ellipsis because no dialog follows", () => {
    const items = workflowRowMenuItems(WORKFLOW, {
      onRenameWorkflow: noop,
      onDuplicateWorkflow: noop,
      onMoveWorkflowToProject: noop,
      onMoveWorkflowToWorkspace: noop,
      onExportWorkflow: noop,
      onDeleteWorkflow: noop,
    });

    expect(items.map((item) => item.label)).toEqual([
      "Rename…",
      "Duplicate",
      "Move to project…",
      "Move to workspace…",
      "Export…",
      "Delete workflow…",
    ]);
    expect(items[1]).toMatchObject({ key: "duplicate" });
    expect(items[1]?.destructive).toBeUndefined();
  });

  it("duplicates the row's workflow when chosen from its menu", async () => {
    const onDuplicateWorkflow = vi.fn();
    const user = userEvent.setup();
    renderWorkflowItem(false, onDuplicateWorkflow);

    fireEvent.keyDown(screen.getByRole("button", { name: /Place order/ }), {
      key: "ContextMenu",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    expect(onDuplicateWorkflow).toHaveBeenCalledTimes(1);
    expect(onDuplicateWorkflow).toHaveBeenCalledWith(WORKFLOW);
  });
});

describe("a project's workflows", () => {
  it("are listed in the order the project runs them", () => {
    const member = (workflowId: string, name: string): WorkflowListItem => ({
      ...WORKFLOW,
      workflowId,
      name,
      collectionId: PROJECT.collectionId,
    });
    const project: Project = {
      ...PROJECT,
      workflowOrder: [
        { workflowId: "pay", order: 0, enabled: true, continueOnFail: true },
        { workflowId: "login", order: 1, enabled: true, continueOnFail: true },
      ],
    };
    // Newest first, as the store holds them.
    renderProjectItem(
      [member("late", "Late"), member("pay", "Pay"), member("login", "Login")],
      {},
      project,
    );

    const names = screen
      .getAllByText(/^(Late|Pay|Login)$/)
      .map((element) => element.textContent);
    expect(names).toEqual(["Pay", "Login", "Late"]);
  });
});

describe("project row open action", () => {
  it("leads the project's context menu and opens the project by id", () => {
    const onOpenProject = vi.fn();
    const items = projectRowMenuItems(PROJECT, PROJECT.collectionId, {
      onOpenProject,
      onRenameProject: noop,
      onMoveProjectToWorkspace: noop,
      onAddWorkflowToProject: noop,
      onExportProject: noop,
      onDeleteProject: noop,
    });

    const first = items[0];
    expect(items).toHaveLength(6);
    expect(first).toMatchObject({ key: "open", label: "Open project" });
    first?.onSelect();
    expect(onOpenProject).toHaveBeenCalledWith(PROJECT.collectionId);
  });

  it("opens from the hover strip without toggling the row", () => {
    const onOpenProject = vi.fn();
    const onToggle = vi.fn();
    renderProjectItem([], { onOpenProject, onToggle });

    // `fireEvent`: the strip is `pointer-events-none` until the row is hovered,
    // and jsdom applies no hover state for user-event's pointer checks.
    fireEvent.click(screen.getByRole("button", { name: "Open project" }));

    expect(onOpenProject).toHaveBeenCalledWith(PROJECT.collectionId);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("leaves the row's own click toggling expansion", () => {
    const onOpenProject = vi.fn();
    const onToggle = vi.fn();
    renderProjectItem([], { onOpenProject, onToggle });

    fireEvent.click(screen.getByRole("button", { name: /Checkout/ }));

    expect(onToggle).toHaveBeenCalledWith(PROJECT.collectionId);
    expect(onOpenProject).not.toHaveBeenCalled();
  });
});

describe("sidebar row inline actions", () => {
  it("keeps destructive delete out of the workflow hover strip", () => {
    renderWorkflowItem();

    expect(
      screen.queryByRole("button", { name: "Delete workflow permanently" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Export workflow" }),
    ).toBeInTheDocument();
  });

  it("keeps destructive delete out of the project hover strip", () => {
    renderProjectItem();

    expect(
      screen.queryByRole("button", { name: "Delete project permanently" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Export project" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open project" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("agent-launch")).toBeInTheDocument();
  });
});

describe("sidebar selected row", () => {
  it("wears the nav's current-location plate, not an accent wash", () => {
    renderWorkflowItem(true);
    const trigger = screen.getByRole("button", { name: /Place order/ });
    const row = trigger.parentElement as HTMLElement;

    expect(trigger).toHaveAttribute("aria-current", "page");
    expect(row).toHaveClass("bg-surface-raised");
    expect(row).toHaveClass("shadow-lit");
    expect(row).not.toHaveClass("bg-primary/10");
    expect(row).not.toHaveClass("focus-within:bg-surface-hover");

    // The accent marks only the leading icon; the name stays ink.
    expect(trigger.querySelector("svg")).toHaveClass("text-primary");
    expect(screen.getByText("Place order")).toHaveClass("text-text-primary");
    expect(screen.getByText("Place order")).not.toHaveClass("text-primary");
  });

  it("keeps an unselected row quieter than the selected one", () => {
    renderWorkflowItem();
    const trigger = screen.getByRole("button", { name: /Place order/ });
    const row = trigger.parentElement as HTMLElement;

    expect(trigger).not.toHaveAttribute("aria-current");
    expect(row).not.toHaveClass("bg-surface-raised");
    expect(row).not.toHaveClass("shadow-lit");
    // Hover is the nav's wash alone: a hairline frame would out-weigh the
    // selected plate's lit edge.
    expect(row).toHaveClass("hover:bg-surface-hover");
    // Keyboard focus lights the row under the action strip it reveals, so the
    // row and the strip never read as two different rows. Only
    // `:focus-visible` lights it: a mouse click must leave the row plain once
    // the pointer leaves.
    expect(row).toHaveClass("has-[:focus-visible]:bg-surface-hover");
    expect(row).not.toHaveClass("focus-within:bg-surface-hover");
    expect(row).not.toHaveClass("hover:border-border");
    // The ring belongs to the plate: a ring on the button would be covered by
    // the action strip at the row's right end.
    expect(row).toHaveClass("has-[>button:focus-visible]:outline-2");
    expect(trigger).not.toHaveClass("focus-visible:outline-2");
    expect(trigger).toHaveClass("focus-visible:outline-none");
    expect(trigger.querySelector("svg")).toHaveClass("text-text-muted");
  });

  it("does not paint the project icon with the accent", () => {
    renderProjectItem();
    const trigger = screen.getByRole("button", { name: /Checkout/ });

    expect(trigger.querySelector("svg")).toHaveClass("text-text-muted");
    expect(trigger.querySelector("svg")).not.toHaveClass("text-primary");
  });

  it("gives the project row the same keyboard-only wash as a workflow", () => {
    renderProjectItem();
    const trigger = screen.getByRole("button", { name: /Checkout/ });
    const row = trigger.parentElement as HTMLElement;

    expect(row).toHaveClass("hover:bg-surface-hover");
    expect(row).toHaveClass("has-[:focus-visible]:bg-surface-hover");
    expect(row).not.toHaveClass("focus-within:bg-surface-hover");
    // Same ring placement as a workflow row.
    expect(row).toHaveClass("has-[>button:focus-visible]:outline-2");
    expect(trigger).not.toHaveClass("focus-visible:outline-2");
    expect(trigger).toHaveClass("focus-visible:outline-none");
  });
});

describe("sidebar row keyboard menus", () => {
  it("opens a workflow's menu with Shift+F10", async () => {
    renderWorkflowItem();

    fireEvent.keyDown(screen.getByRole("button", { name: /Place order/ }), {
      key: "F10",
      shiftKey: true,
    });

    const menu = await screen.findByRole("menu", {
      name: 'Workflow "Place order"',
    });
    const items = screen.getAllByRole("menuitem");
    expect(menu).toBeInTheDocument();
    expect(items.at(-1)).toHaveTextContent("Delete workflow…");
  });

  it("opens a project's menu with the ContextMenu key", async () => {
    renderProjectItem();

    fireEvent.keyDown(screen.getByRole("button", { name: /Checkout/ }), {
      key: "ContextMenu",
    });

    expect(
      await screen.findByRole("menu", { name: 'Project "Checkout"' }),
    ).toBeInTheDocument();
  });
});

describe("sidebar row menu highlight", () => {
  it("keeps the project row highlighted while its menu is open", () => {
    renderProjectItem();
    const trigger = screen.getByRole("button", { name: /Checkout/ });

    fireEvent.keyDown(trigger, { key: "ContextMenu" });

    expect(trigger.parentElement).toHaveClass("bg-surface-hover");
    expect(trigger.parentElement).not.toHaveClass(
      "dark:bg-surface-dark-overlay",
    );
    // The strip stays with the wash: the menu holds focus in its portal, which
    // is outside the row, so hover/focus alone would hide it.
    expect(trigger.parentElement?.querySelector("div.absolute")).toHaveClass(
      "opacity-100",
    );
  });

  it("keeps the workflow row highlighted while its menu is open", () => {
    renderWorkflowItem();
    const trigger = screen.getByRole("button", { name: /Place order/ });

    fireEvent.keyDown(trigger, { key: "ContextMenu" });

    expect(trigger.parentElement).toHaveClass("bg-surface-hover");
    expect(trigger.parentElement).not.toHaveClass(
      "dark:bg-surface-dark-overlay",
    );
    expect(trigger.parentElement?.querySelector("div.absolute")).toHaveClass(
      "opacity-100",
    );
  });
});

describe("project item assign menu", () => {
  it("lets Headless UI own the anchored height and keeps the list scrollable", async () => {
    const user = userEvent.setup();
    renderProjectItem([LOOSE_WORKFLOW]);

    await user.click(screen.getByRole("button", { name: "Assign" }));

    const menu = (
      await screen.findByRole("menuitem", { name: "Review order" })
    ).closest('[role="menu"]');
    expect(menu).toHaveClass("[--anchor-max-height:10rem]", "w-56");
    expect(menu).toHaveClass("overflow-y-auto");
    expect(menu).not.toHaveClass("max-h-40");
  });

  it("exposes expanded state and closes on Escape", async () => {
    const user = userEvent.setup();
    renderProjectItem([LOOSE_WORKFLOW]);

    const trigger = screen.getByRole("button", { name: "Assign" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("menuitem", { name: "Review order" }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false"),
    );
  });
});

describe("project item empty state", () => {
  it("folds the empty message into the Add workflow row", () => {
    renderProjectItem();

    expect(screen.getByText("No workflows yet")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add workflow" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No workflows in this project"),
    ).not.toBeInTheDocument();
  });

  it("truncates the message instead of pushing the actions out of the sidebar", () => {
    renderProjectItem([LOOSE_WORKFLOW]);

    const message = screen.getByText("No workflows yet");
    expect(message).toHaveClass("min-w-0", "truncate");
    expect(message).not.toHaveClass("shrink-0");

    const add = screen.getByRole("button", { name: "Add workflow" });
    expect(add).toHaveClass("shrink-0", "whitespace-nowrap");

    const assign = screen.getByRole("button", { name: "Assign" });
    expect(assign).toHaveClass("shrink-0", "whitespace-nowrap");

    expect(message.closest("ul")).toHaveClass("overflow-x-hidden");
  });
});

describe("WorkflowItemBadges", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps the metadata on one non-wrapping line", () => {
    const { container } = render(
      <WorkflowItemBadges nodeCount={3} labels={LABELS} />,
    );

    const line = container.firstElementChild as HTMLElement;
    expect(line).toHaveClass("whitespace-nowrap");
    expect(line).not.toHaveClass("flex-wrap");
    expect(screen.getByText("3 nodes")).toHaveClass("shrink-0");
  });
});
