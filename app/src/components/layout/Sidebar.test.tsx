import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import useNavigationStore from "../../stores/NavigationStore";

/**
 * The component-instance counters prove the body is kept mounted rather than
 * rebuilt on a collapse: a remount would increment them again.
 */
const counters = vi.hoisted(() => ({ header: 0, agents: 0 }));

vi.mock("./SidebarHeader", async () => {
  const React = await import("react");
  return {
    SidebarHeader: () => {
      React.useEffect(() => {
        counters.header += 1;
      }, []);
      return React.createElement("div", {
        "data-testid": "sidebar-header",
        tabIndex: -1,
      });
    },
  };
});

vi.mock("../AgentsManager", async () => {
  const React = await import("react");
  return {
    default: () => {
      React.useEffect(() => {
        counters.agents += 1;
      }, []);
      return React.createElement("div", { "data-testid": "agents-manager" });
    },
  };
});

vi.mock("./SidebarHead", () => ({ SidebarHead: () => null }));
vi.mock("../organisms/WorkspaceRailButton", () => ({
  WorkspaceRailButton: () => null,
}));
vi.mock("./SidebarNav", () => ({ SidebarNav: () => null }));
vi.mock("./SidebarFooter", () => ({ SidebarFooter: () => null }));
vi.mock("./sidebar/WorkflowList", () => ({ WorkflowList: () => null }));
vi.mock("./sidebar/ProjectList", () => ({ ProjectList: () => null }));
vi.mock("./sidebar/SettingsContent", () => ({ SettingsContent: () => null }));
vi.mock("./sidebar/SidebarRowDialogs", () => ({
  SidebarRowDialogs: () => null,
}));
vi.mock("../../hooks/useScopeContext", () => ({
  useScopeContext: () => ({
    workspaceId: null,
    workspaceSlug: null,
    orgId: null,
    orgSlug: null,
    isReady: false,
  }),
}));

const noop = (): void => undefined;

function renderSidebar(collapsed: boolean) {
  return render(
    <MemoryRouter>
      <Sidebar
        collapsed={collapsed}
        onToggleCollapsed={noop}
        onRevealSection={noop}
      />
    </MemoryRouter>,
  );
}

function sidebarBody(): HTMLElement {
  const header = screen.getByTestId("sidebar-header");
  const body = header.parentElement;
  if (body === null) throw new Error("sidebar body wrapper missing");
  return body;
}

beforeEach(() => {
  counters.header = 0;
  counters.agents = 0;
  act(() =>
    useNavigationStore.setState({
      selectedNavVal: "workflows",
      collapseNavBar: false,
      sidebarOverlayOpen: false,
    }),
  );
});

afterEach(() => {
  act(() =>
    useNavigationStore.setState({
      selectedNavVal: "workflows",
      collapseNavBar: false,
      sidebarOverlayOpen: false,
    }),
  );
});

describe("Sidebar body", () => {
  it("keeps the enlarged body mounted while railed, and hides it from focus and assistive tech", () => {
    const { rerender } = renderSidebar(false);
    expect(counters.header).toBe(1);

    rerender(
      <MemoryRouter>
        <Sidebar
          collapsed={true}
          onToggleCollapsed={noop}
          onRevealSection={noop}
        />
      </MemoryRouter>,
    );

    // Same instance, still in the document: scroll position and local state
    // survive the collapse.
    expect(counters.header).toBe(1);
    expect(screen.getByTestId("sidebar-header")).toBeInTheDocument();
    expect(sidebarBody()).toHaveClass("invisible");
    expect(sidebarBody()).toHaveAttribute("inert");

    rerender(
      <MemoryRouter>
        <Sidebar
          collapsed={false}
          onToggleCollapsed={noop}
          onRevealSection={noop}
        />
      </MemoryRouter>,
    );

    expect(counters.header).toBe(1);
    expect(sidebarBody()).not.toHaveClass("invisible");
    expect(sidebarBody()).not.toHaveAttribute("inert");
  });

  it("moves focus to the main column when it rails with focus inside the body", () => {
    const tree = (collapsed: boolean) => (
      <MemoryRouter>
        <Sidebar
          collapsed={collapsed}
          onToggleCollapsed={noop}
          onRevealSection={noop}
        />
        <main id="main-content" tabIndex={-1} data-testid="main-column" />
      </MemoryRouter>
    );
    const { rerender } = render(tree(false));
    screen.getByTestId("sidebar-header").focus();
    expect(document.activeElement).toBe(screen.getByTestId("sidebar-header"));

    rerender(tree(true));

    expect(document.activeElement).toBe(screen.getByTestId("main-column"));
  });

  it("leaves focus alone when it rails with focus outside the body", () => {
    const tree = (collapsed: boolean) => (
      <MemoryRouter>
        <button type="button" data-testid="elsewhere">
          elsewhere
        </button>
        <Sidebar
          collapsed={collapsed}
          onToggleCollapsed={noop}
          onRevealSection={noop}
        />
        <main id="main-content" tabIndex={-1} />
      </MemoryRouter>
    );
    const { rerender } = render(tree(false));
    screen.getByTestId("elsewhere").focus();

    rerender(tree(true));

    expect(document.activeElement).toBe(screen.getByTestId("elsewhere"));
  });

  it("keeps the Agents section mounted across a collapse", () => {
    act(() => useNavigationStore.setState({ selectedNavVal: "agents" }));
    const { rerender } = renderSidebar(false);

    expect(counters.agents).toBe(1);
    expect(screen.getByTestId("agents-manager")).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <Sidebar
          collapsed={true}
          onToggleCollapsed={noop}
          onRevealSection={noop}
        />
      </MemoryRouter>,
    );

    // The agent list owns no terminal (that lives in AgentDock), so keeping it
    // mounted cannot take a second MessagePort; it also must not remount.
    expect(counters.agents).toBe(1);
    expect(screen.getByTestId("agents-manager")).toBeInTheDocument();
  });
});
