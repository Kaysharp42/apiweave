import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  Outlet,
  useNavigate,
} from "react-router";
import MainLayout from "../MainLayout";
import { PageRouteFrame } from "../PageRouteFrame";
import { PageColumn } from "../PageColumn";
import useCanvasSurfaceStore from "../../../stores/CanvasSurfaceStore";
import useNavigationStore from "../../../stores/NavigationStore";

// Allotment measures real DOM nodes and jsdom has no ResizeObserver, so the
// split becomes plain wrappers. What these tests assert lives in MainLayout's
// tree shape, not in Allotment.
vi.mock("allotment", () => {
  const Pane = ({ children }: { readonly children?: ReactNode }) => (
    <div>{children}</div>
  );
  const AllotmentView = ({ children }: { readonly children?: ReactNode }) => (
    <div>{children}</div>
  );
  const Allotment = Object.assign(AllotmentView, {
    Pane,
  }) as unknown as typeof import("allotment").Allotment;
  return { Allotment, LayoutPriority: { Normal: 0, Low: 1, High: 2 } };
});

// Module-scoped: a remount resets component state, so only a counter that
// outlives the instance can tell a re-render from a rebuild.
let canvasMounts = 0;

vi.mock("../Workspace", () => ({
  Workspace: ({ active }: { readonly active?: boolean }) => {
    useEffect(() => {
      canvasMounts += 1;
    }, []);
    return <div data-testid="canvas" data-active={String(active ?? true)} />;
  },
}));

vi.mock("../Sidebar", () => ({
  Sidebar: () => <div data-testid="sidebar" />,
}));
vi.mock("../WorkspaceDialogs", () => ({
  WorkspaceDialogs: () => null,
}));
vi.mock("../StatusBar", () => ({ StatusBar: () => null }));
vi.mock("../../organisms/WorkspaceSwitcherHost", () => ({
  WorkspaceSwitcherHost: () => null,
}));
vi.mock("../../organisms/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));
vi.mock("../../organisms/AgentDock", () => ({
  AgentDock: () => <div data-testid="agent-dock" />,
}));
vi.mock("../../../contexts/AgentSessionsContext", () => ({
  AgentSessionsProvider: ({ children }: { readonly children?: ReactNode }) => (
    <>{children}</>
  ),
}));

const CANVAS_PATH = "/ws/workflows";
const PAGE_PATH = "/ws/settings/environments";
const TUTORIAL_PATH = "/ws/tutorials";

/** Stands in for `App`'s `CanvasRoute`: a workflows path renders nothing. */
const CanvasRoute = () => null;

/** Stands in for `App`'s `WorkspacePageRoute` — the same jobs, through the real
 * frame and page column so the field and the centred column are the ones the
 * app ships. */
function PageSurface({ children }: { readonly children: ReactNode }) {
  const setCovered = useCanvasSurfaceStore((state) => state.setCovered);
  useLayoutEffect(() => {
    setCovered(true);
    return () => setCovered(false);
  }, [setCovered]);
  return (
    <PageRouteFrame>
      <PageColumn>
        <div data-testid="page-surface">{children}</div>
      </PageColumn>
    </PageRouteFrame>
  );
}

/** Outside `Routes` so navigating never unmounts the button itself. */
function Go() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate(CANVAS_PATH)}>
        go canvas
      </button>
      <button type="button" onClick={() => navigate(PAGE_PATH)}>
        go page
      </button>
      <button type="button" onClick={() => navigate(TUTORIAL_PATH)}>
        go tutorial
      </button>
    </>
  );
}

/**
 * The shell as `App` wires it: one layout route, a workflows path that renders
 * nothing, and a page path whose element covers the canvas.
 */
function renderShellAt(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Go />
      <Routes>
        <Route
          element={
            <MainLayout>
              <Outlet />
            </MainLayout>
          }
        >
          <Route path={CANVAS_PATH} element={<CanvasRoute />} />
          <Route
            path={PAGE_PATH}
            element={
              <PageSurface>
                <div>Environments</div>
              </PageSurface>
            }
          />
          <Route
            path={TUTORIAL_PATH}
            element={
              <PageSurface>
                <div>Tutorials</div>
              </PageSurface>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const click = (label: string) =>
  act(() => {
    screen.getByRole("button", { name: label }).click();
  });

describe("MainLayout", () => {
  beforeEach(() => {
    canvasMounts = 0;
    act(() => useCanvasSurfaceStore.setState({ isCovered: false }));
    // jsdom's canvas has no 2D context and logs when asked for one. The field
    // itself is covered by `AsciiField.test.tsx`.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    act(() =>
      useNavigationStore.setState({
        selectedNavVal: "workflows",
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Both responsive branches used to be in the DOM at once, toggled by
  // `hidden md:flex`, so everything inside `<main>` was built twice: two
  // canvases, two `WorkflowProvider`s, two tab bars, and an agent terminal whose
  // session port went to the copy nobody could see.
  it("mounts one content column, not one per responsive branch", () => {
    const { container } = renderShellAt(CANVAS_PATH);

    expect(container.querySelectorAll("#main-content")).toHaveLength(1);
    expect(screen.getAllByTestId("canvas")).toHaveLength(1);
    expect(screen.getAllByTestId("sidebar")).toHaveLength(1);
    expect(canvasMounts).toBe(1);
  });

  // The sidebar's collapse is a width change, not a shell rebuild: a re-keyed
  // split would remount the canvas and lose unsaved node and edge edits.
  it("keeps the canvas mounted when the sidebar collapses and expands", () => {
    renderShellAt(CANVAS_PATH);
    expect(canvasMounts).toBe(1);

    act(() => useNavigationStore.getState().toggleNavBarCollapse());
    expect(canvasMounts).toBe(1);

    act(() => useNavigationStore.getState().toggleNavBarCollapse());
    expect(canvasMounts).toBe(1);
  });

  // The whole point of the persistent canvas: a trip through Settings used to
  // rebuild ReactFlow, which reset the viewport and dropped unsaved edits.
  it("keeps the canvas mounted across a round trip through a page route", () => {
    renderShellAt(CANVAS_PATH);
    expect(canvasMounts).toBe(1);

    click("go page");
    expect(screen.getByTestId("page-surface")).toBeInTheDocument();
    expect(canvasMounts).toBe(1);

    click("go canvas");
    expect(screen.queryByTestId("page-surface")).toBeNull();
    expect(canvasMounts).toBe(1);
  });

  // `display`, not `visibility`: ReactFlow re-declares `visibility: visible` on
  // its nodes, and a descendant wins that, so a hidden ancestor left the nodes
  // painted, focusable and announced behind the page.
  it("hides the canvas and stands it down while a page covers it", () => {
    renderShellAt(CANVAS_PATH);

    click("go page");

    const canvas = screen.getByTestId("canvas");
    expect(canvas.parentElement).toHaveStyle({ display: "none" });
    expect(canvas).toHaveAttribute("data-active", "false");
  });

  it("shows the canvas and lets it act again once the page goes away", () => {
    renderShellAt(PAGE_PATH);
    expect(screen.getByTestId("canvas")).toHaveAttribute(
      "data-active",
      "false",
    );

    click("go canvas");

    const canvas = screen.getByTestId("canvas");
    expect(canvas.parentElement).not.toHaveStyle({ display: "none" });
    expect(canvas).toHaveAttribute("data-active", "true");
  });

  // The tutorial is a page route too: it must cover the canvas without
  // unmounting it, so a reader can return to their workflow untouched.
  it("covers the canvas for the tutorial route without rebuilding it", () => {
    renderShellAt(CANVAS_PATH);
    expect(canvasMounts).toBe(1);

    click("go tutorial");

    expect(screen.getByText("Tutorials")).toBeInTheDocument();
    expect(canvasMounts).toBe(1);
    const canvas = screen.getByTestId("canvas");
    expect(canvas.parentElement).toHaveStyle({ display: "none" });
    expect(canvas).toHaveAttribute("data-active", "false");

    click("go canvas");
    expect(canvasMounts).toBe(1);
    expect(screen.getByTestId("canvas")).toHaveAttribute("data-active", "true");
  });

  // The ASCII field is page-route only: the canvas is a spatial workspace and
  // the accent does not belong behind its nodes.
  it("mounts the ASCII field on page routes and never on the canvas", () => {
    renderShellAt(CANVAS_PATH);
    expect(screen.queryByTestId("ascii-field")).toBeNull();

    click("go page");
    expect(screen.getByTestId("ascii-field")).toBeInTheDocument();

    click("go canvas");
    expect(screen.queryByTestId("ascii-field")).toBeNull();
  });

  // Page content is a centred 1160px column; the canvas stays full-bleed.
  it("centres page content in the shared column and leaves the canvas full-bleed", () => {
    renderShellAt(PAGE_PATH);

    const page = screen.getByTestId("page-surface");
    expect(page.parentElement).toHaveClass("max-w-[1160px]", "mx-auto");

    click("go canvas");
    expect(screen.queryByTestId("page-surface")).toBeNull();
    expect(document.querySelector(".max-w-\\[1160px\\]")).toBeNull();
  });
});
