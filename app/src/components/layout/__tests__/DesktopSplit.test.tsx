import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, type ReactNode } from "react";
import { DesktopSplit } from "../MainLayout";
import useAgentDockStore from "../../../stores/AgentDockStore";
import useNavigationStore from "../../../stores/NavigationStore";
import { AUTO_RAIL_QUERY } from "../../../hooks/useSidebarChrome";

interface AllotmentPaneProps {
  readonly children?: ReactNode;
  readonly visible?: boolean;
}

interface AllotmentProps {
  readonly children?: ReactNode;
}

// Allotment measures real DOM nodes; jsdom has no ResizeObserver, so the split
// is replaced with plain wrappers that record pane visibility. The regression
// this guards lives in DesktopSplit's tree shape, not in Allotment itself.
vi.mock("allotment", () => {
  const Pane = ({ children, visible }: AllotmentPaneProps) => (
    <div data-testid="allotment-pane" data-visible={visible ?? true}>
      {children}
    </div>
  );

  const Allotment = Object.assign(
    ({ children }: AllotmentProps) => <div data-testid="allotment">{children}</div>,
    { Pane },
  ) as unknown as typeof import("allotment").Allotment;

  // Re-exported because DesktopSplit reads it at module scope to set pane
  // priorities; a mock without it fails the import, not the assertion.
  const LayoutPriority = { Normal: 0, Low: 1, High: 2 } as const;

  return { Allotment, LayoutPriority };
});

// DesktopSplit lives in MainLayout, whose module imports pull in the canvas
// tree; none of it renders here, so the siblings are stubbed out.
vi.mock("../Workspace", () => ({ Workspace: () => null }));
vi.mock("../Sidebar", () => ({
  Sidebar: ({ collapsed }: { readonly collapsed: boolean }) => (
    <div data-testid="sidebar" data-collapsed={String(collapsed)} />
  ),
}));
vi.mock("../MainFooter", () => ({ MainFooter: () => null }));
vi.mock("../../organisms/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));
vi.mock("../../../contexts/AgentSessionsContext", () => ({
  AgentSessionsProvider: ({
    children,
  }: {
    readonly children?: ReactNode;
  }) => <>{children}</>,
}));
vi.mock("../../organisms/AgentDock", () => ({
  AgentDock: () => <div data-testid="agent-dock" />,
}));

// Module-scoped rather than component state: a remount resets state, so the
// counter inside the component would show 1 after the new instance's first
// effect too. Only a counter that survives the instance counts remounts.
let mounts = 0;

function MountCounter() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return <div data-testid="mount-counter" />;
}

/** Pane order is load-bearing: the agent column, then the workspace. */
const AGENT_PANE_INDEX = 0;

function mockViewport(matchesAutoRail: boolean) {
  const listeners = new Set<() => void>();
  let narrow = matchesAutoRail;

  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === AUTO_RAIL_QUERY ? narrow : false;
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => {
      if (query === AUTO_RAIL_QUERY) listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      if (query === AUTO_RAIL_QUERY) listeners.delete(listener);
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia;

  return {
    setNarrow(next: boolean) {
      narrow = next;
      for (const listener of listeners) listener();
    },
  };
}

function sidebarWidth(): string {
  return screen.getByTestId("sidebar").parentElement?.style.width ?? "";
}

describe("DesktopSplit", () => {
  beforeEach(() => {
    mounts = 0;
    act(() => {
      useAgentDockStore.getState().close();
      useNavigationStore.setState({
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      });
      window.matchMedia = undefined as unknown as typeof window.matchMedia;
    });
  });

  afterEach(() => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
  });

  it("renders one sidebar holding both the global nav and the list", () => {
    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    expect(screen.getAllByTestId("sidebar")).toHaveLength(1);
    expect(sidebarWidth()).toBe("248px");
  });

  it("collapses the sidebar to the 68px rail from the persisted preference", () => {
    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    act(() => useNavigationStore.getState().toggleNavBarCollapse());

    expect(screen.getByTestId("sidebar")).toHaveAttribute(
      "data-collapsed",
      "true",
    );
    expect(sidebarWidth()).toBe("68px");
  });

  // The automatic rail is viewport state, not a preference: it must not write
  // `collapseNavBar`, or widening the window would leave the user stuck in the
  // rail they never chose.
  it("auto-rails a narrow window without overwriting the preference, then restores it", () => {
    const viewport = mockViewport(true);

    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    expect(screen.getByTestId("sidebar")).toHaveAttribute(
      "data-collapsed",
      "true",
    );
    expect(sidebarWidth()).toBe("68px");
    expect(useNavigationStore.getState().collapseNavBar).toBe(false);

    act(() => viewport.setNarrow(false));

    expect(screen.getByTestId("sidebar")).toHaveAttribute(
      "data-collapsed",
      "false",
    );
    expect(sidebarWidth()).toBe("248px");
    expect(useNavigationStore.getState().collapseNavBar).toBe(false);
  });

  it("opens the full sidebar as an overlay while auto-railed, without persisting it", () => {
    mockViewport(true);

    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    act(() => useNavigationStore.getState().setSidebarOverlayOpen(true));

    expect(screen.getByTestId("sidebar")).toHaveAttribute(
      "data-collapsed",
      "false",
    );
    expect(sidebarWidth()).toBe("248px");
    expect(useNavigationStore.getState().collapseNavBar).toBe(false);
    // The overlay covers the canvas; its backdrop is a sibling of the dock.
    expect(
      document.querySelector(".fixed.inset-0.z-40"),
    ).toBeInTheDocument();
  });

  it("keeps its children mounted across open and close", () => {
    const { unmount } = render(
      <DesktopSplit>
        <MountCounter />
      </DesktopSplit>,
    );

    expect(mounts).toBe(1);

    act(() => useAgentDockStore.getState().openSession("session-1"));
    expect(mounts).toBe(1);

    act(() => useAgentDockStore.getState().close());
    expect(mounts).toBe(1);

    unmount();
  });

  // The canvas holds unsaved node and edge edits; re-keying the split to resize
  // the sidebar used to remount it.
  it("keeps the canvas mounted across a sidebar collapse", () => {
    render(
      <DesktopSplit>
        <MountCounter />
      </DesktopSplit>,
    );

    expect(mounts).toBe(1);

    act(() => useNavigationStore.getState().toggleNavBarCollapse());
    expect(mounts).toBe(1);

    act(() => useNavigationStore.getState().toggleNavBarCollapse());
    expect(mounts).toBe(1);
  });

  it("collapses the agent pane between the sidebar and the canvas while nothing is open", () => {
    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    const panes = screen.getAllByTestId("allotment-pane");
    expect(panes).toHaveLength(2);
    expect(panes[AGENT_PANE_INDEX]).toHaveAttribute("data-visible", "false");

    act(() => useAgentDockStore.getState().openSession("session-1"));
    expect(panes[AGENT_PANE_INDEX]).toHaveAttribute("data-visible", "true");
  });

  it("renders the canvas after the agent column, not before it", () => {
    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    act(() => useAgentDockStore.getState().openSession("session-1"));

    const panes = screen.getAllByTestId("allotment-pane");
    expect(panes[AGENT_PANE_INDEX]).toContainElement(
      screen.getByTestId("agent-dock"),
    );
    expect(panes[AGENT_PANE_INDEX + 1]).toHaveTextContent("canvas");
  });

  // The terminal is mounted whether or not the pane is showing: `visible` hides
  // the column, and a dock that came and went would take its session's
  // MessagePort with it. The pane also always exists, so the canvas pane keeps
  // its index.
  it("keeps the terminal mounted while its pane is collapsed", () => {
    render(
      <DesktopSplit>
        <div>canvas</div>
      </DesktopSplit>,
    );

    const panes = screen.getAllByTestId("allotment-pane");
    expect(panes).toHaveLength(2);
    expect(panes[AGENT_PANE_INDEX]).toHaveAttribute("data-visible", "false");
    expect(screen.getByTestId("agent-dock")).toBeInTheDocument();
  });
});
