import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import type { ProjectListProps } from "../../types";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
}));

// Partial mock: `MemoryRouter` and the rest stay real, only navigation is
// captured, so the assertion is on the path the sidebar hands the router.
vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router")>()),
  useNavigate: () => mocks.navigate,
}));

vi.mock("./SidebarHead", () => ({ SidebarHead: () => null }));
vi.mock("./SidebarNav", () => ({ SidebarNav: () => null }));
vi.mock("./SidebarHeader", () => ({ SidebarHeader: () => null }));
vi.mock("./SidebarFooter", () => ({ SidebarFooter: () => null }));
vi.mock("./sidebar/WorkflowList", () => ({ WorkflowList: () => null }));
vi.mock("./sidebar/SettingsContent", () => ({ SettingsContent: () => null }));
vi.mock("./sidebar/SidebarRowDialogs", () => ({
  SidebarRowDialogs: () => null,
}));
vi.mock("../AgentsManager", () => ({ default: () => null }));

// The row itself is tested beside ProjectItem; here only the wiring from the
// row's open action out to the router matters.
vi.mock("./sidebar/ProjectList", () => ({
  ProjectList: ({ onOpenProject }: ProjectListProps) => (
    <button type="button" onClick={() => onOpenProject("project-1")}>
      open project row
    </button>
  ),
}));

vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: "ws-checkout",
    workspaceSlug: "checkout",
    orgId: null,
    orgSlug: null,
    isReady: true,
  }),
}));

const noop = (): void => undefined;

function renderSidebar(): void {
  render(
    <MemoryRouter>
      <Sidebar
        collapsed={false}
        onToggleCollapsed={noop}
        onRevealSection={noop}
      />
    </MemoryRouter>,
  );
}

describe("sidebar project navigation", () => {
  beforeEach(() => {
    mocks.navigate.mockReset();
  });

  it("opens the project page for the workspace the row belongs to", () => {
    renderSidebar();

    fireEvent.click(screen.getByRole("button", { name: "open project row" }));

    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith(
      "/personal/checkout/projects/project-1",
    );
  });
});
