import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WorkflowListItem } from "../types";

const { Sidebar } = await import("../components/layout/Sidebar");
const { default: useSidebarStore } = await import("../stores/SidebarStore");
const { default: useNavigationStore } = await import("../stores/NavigationStore");

vi.mock("react-router", () => ({ useNavigate: () => () => undefined }));
vi.mock("../hooks/useScopeContext", () => ({
  useScopeContext: () => ({ workspaceId: "ws-1", workspaceSlug: "one", orgId: null, orgSlug: null, isReady: true }),
}));
vi.mock("../components/organisms/AgentLaunchButton", () => ({ AgentLaunchButton: () => null }));
vi.mock("../components/layout/SidebarHeader", () => ({ SidebarHeader: () => null }));
vi.mock("../components/layout/SidebarNav", () => ({ SidebarNav: () => null }));
vi.mock("../components/layout/SidebarHead", () => ({ SidebarHead: () => null }));
vi.mock("../components/layout/SidebarFooter", () => ({ SidebarFooter: () => null }));
vi.mock("../components/organisms/WorkspaceRailButton", () => ({ WorkspaceRailButton: () => null }));
vi.mock("../components/layout/sidebar/SidebarRowDialogs", () => ({ SidebarRowDialogs: () => null }));

const inProject = { workflowId: "wf-1", workspaceId: "ws-1", name: "Checkout", collectionId: "proj-1" } as WorkflowListItem;

const shop = () => [{ collectionId: "proj-1", workspaceId: "ws-1", name: "Shop" }];

/** `list` answers `workflows.listItems` and `projects` answers `projects.list`; everything else is empty. */
function sidebar(list: (includeAttached: boolean) => WorkflowListItem[], projects: () => unknown[] = shop) {
  vi.stubGlobal("__APIWEAVE_IPC__", {
    invoke: async (domain: string, action: string, input: { includeAttached?: boolean }) => ({
      ok: true,
      data: {
        items:
          `${domain}.${action}` === "workflows.listItems"
            ? list(input.includeAttached === true)
            : `${domain}.${action}` === "projects.list"
              ? projects()
              : [],
        total: 0,
      },
    }),
    onRunProgress: () => () => undefined,
  });
  useSidebarStore.setState({ activeWorkspaceId: null });
  render(<Sidebar collapsed={false} onToggleCollapsed={() => undefined} onRevealSection={() => undefined} />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useNavigationStore.setState({ selectedNavVal: "workflows" });
});

describe("an empty list of workflows in the sidebar", () => {
  it("says that the workflows are in projects when all of them are", async () => {
    sidebar((includeAttached) => (includeAttached ? [inProject] : []));

    expect(await screen.findByText("No workflows outside projects yet")).toBeInTheDocument();
    expect(screen.queryByText("No workflows yet")).not.toBeInTheDocument();
  });

  it("says that they could not be loaded, and reads them again on Try again", async () => {
    let works = false;
    sidebar(() => {
      if (!works) throw new Error("disk");
      return [];
    });
    const user = userEvent.setup();

    expect(await screen.findByText("Workflows could not be loaded")).toBeInTheDocument();
    works = true;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("No workflows yet")).toBeInTheDocument();
  });

  it("says so under a project too", async () => {
    useNavigationStore.setState({ selectedNavVal: "projects" });
    sidebar((includeAttached) => {
      if (includeAttached) throw new Error("disk");
      return [{ ...inProject, collectionId: null }];
    });
    const user = userEvent.setup();

    await act(() => useSidebarStore.getState().refreshAll("projects"));
    await user.click(await screen.findByRole("button", { name: /^Shop/ }));

    expect(screen.getByText("Could not load")).toBeInTheDocument();
    expect(screen.queryByText("No workflows yet")).not.toBeInTheDocument();
    // Nor a count of workflows that were never read.
    expect(screen.getByRole("button", { name: /^Shop/ })).toHaveTextContent(/^Shop$/);
  });

  it("says so for the projects, and reads them again on Try again", async () => {
    useNavigationStore.setState({ selectedNavVal: "projects" });
    let works = false;
    sidebar(
      () => [],
      () => {
        if (!works) throw new Error("disk");
        return [];
      },
    );
    const user = userEvent.setup();

    expect(await screen.findByText("Projects could not be loaded")).toBeInTheDocument();
    works = true;
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
  });
});
