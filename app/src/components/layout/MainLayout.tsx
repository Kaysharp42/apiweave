import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { Allotment, LayoutPriority } from "allotment";
import "allotment/dist/style.css";
import { useLocation } from "react-router";
import { SidebarDock } from "./SidebarDock";
import { Workspace } from "./Workspace";
import { MainFooter } from "./MainFooter";
import { StatusBar } from "./StatusBar";
import { useShallow } from "zustand/react/shallow";
import { AgentSessionsProvider } from "../../contexts/AgentSessionsContext";
import useCanvasSurfaceStore from "../../stores/CanvasSurfaceStore";
import { useOpenAgentSessionId } from "../../hooks/useAgentDockControls";
import { useNavigationSelection, useSidebarOverlayControls } from "../../hooks/useNavigationControls";
import { useSidebarChrome } from "../../hooks/useSidebarChrome";
import { Sidebar } from "./Sidebar";
import useSidebarStore from "../../stores/SidebarStore";
import useEnvironmentStore from "../../stores/EnvironmentStore";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { HorizontalDivider } from "../atoms/HorizontalDivider";
import { AgentDock } from "../organisms/AgentDock";
import { UpdateBanner } from "../organisms/UpdateBanner";
import { AboutDialog } from "../organisms/AboutDialog";
import { ErrorBoundary } from "../molecules/ErrorBoundary";
import { useOwnWindowChrome } from "../../stores/WindowChromeStore";
import type { MainLayoutProps } from "../../types/MainLayoutProps";
import { isSettingsRoute } from "../../utils/isSettingsRoute";

// The tutorial companion carries the whole lesson curriculum. It is mounted for
// every session but paints only during a lesson, so the curriculum belongs in
// its own chunk rather than in the canvas entry.
const TutorialCompanionHost = lazy(() =>
  import("../TutorialCompanionHost").then((module) => ({
    default: module.TutorialCompanionHost,
  })),
);

/**
 * Below Tailwind's `md`, where the layout drops to a single content column.
 * 767.98 rather than 767 because the viewport can land on a fractional width
 * under a non-integer device pixel ratio.
 *
 * This now *chooses* a branch rather than hiding one: crossing it swaps
 * `CompactShell` for `DesktopSplit`, which remounts the content. The desktop
 * shell clamps its window to `minWidth: 800`, so only the browser build can
 * cross it, and only by a deliberate resize.
 */
const COMPACT_LAYOUT_QUERY = "(max-width: 767.98px)";

/** Roughly 60 columns of the terminal's 12px monospace, plus its chrome. */
const AGENT_PANE_PREFERRED = 420;
const AGENT_PANE_MIN = 280;
const AGENT_PANE_MAX = 900;

export function MainLayout({ children }: MainLayoutProps) {
  // The shell draws the window chrome itself (the sidebar's head and each
  // route's own top row are drag surfaces), so the standalone TitleBar — which
  // exists for the routes outside this shell — stands down while it is mounted.
  useOwnWindowChrome();
  const { navigationSelectedValue, setNavState } = useNavigationSelection();
  const location = useLocation();
  // One selector rather than three. The claim `useShallow` supports here is
  // narrow: the two actions in this object are stable references, so the
  // object identity changes exactly when `activeWorkspaceId` does — which is
  // the same re-render the three separate subscriptions produced. The other
  // stores above and below use separate selectors per consumer for exactly
  // this reason; do not merge them into one.
  const { refreshAll, activeWorkspaceId } = useSidebarStore(
    useShallow((state) => ({
      refreshAll: state.refreshAll,
      activeWorkspaceId: state.activeWorkspaceId,
    })),
  );

  useEffect(() => {
    const workspaceId = useSidebarStore.getState().activeWorkspaceId;
    if (workspaceId) {
      void useEnvironmentStore.getState().fetchEnvironments(workspaceId);
    }
  }, []);

  useEffect(() => {
    if (
      !isSettingsRoute(location.pathname) &&
      navigationSelectedValue === "settings"
    ) {
      setNavState("workflows");
    }
  }, [location.pathname, navigationSelectedValue, setNavState]);

  useEffect(() => {
    const { workflows, allWorkflows } = useSidebarStore.getState();
    if (navigationSelectedValue === "workflows") {
      if (workflows.length === 0) {
        void refreshAll("workflows");
      }
    } else if (navigationSelectedValue === "projects") {
      if (allWorkflows.length === 0) {
        void refreshAll("projects");
      }
    }
  }, [navigationSelectedValue, activeWorkspaceId, refreshAll]);

  // Which shell to build. Exactly one of the two is mounted, so nothing inside
  // `<main>`, and nothing either branch owns, exists twice.
  const isCompact = useMediaQuery(COMPACT_LAYOUT_QUERY);

  // The overlay drawer belongs to one shell branch. Crossing the breakpoint
  // mounts the other branch, so any drawer left open is dropped rather than
  // reappearing over the new layout at the same narrow width.
  const { setSidebarOverlayOpen } = useSidebarOverlayControls();
  useEffect(() => {
    setSidebarOverlayOpen(false);
  }, [isCompact, setSidebarOverlayOpen]);

  // Set by whichever page route currently covers the canvas; see
  // `CanvasSurfaceStore` for why the surface reports this instead of the
  // layout matching the path.
  const isCanvasCovered = useCanvasSurfaceStore((state) => state.isCovered);

  // The content region the companion measures and can make inert. Held here so
  // the host and the inert helper operate on the same element.
  const contentRegionRef = useRef<HTMLDivElement>(null);

  // One content column, built once and handed to whichever branch renders.
  //
  // There is no shell strip above it: the top row is the route's own — the tab
  // bar, the canvas welcome screen, the page head, or the update banner when it
  // shows — and each of those is the drag surface (see Workspace and TabBar).
  const content = (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {/* Renders nothing unless there is an update to act on. It is a strip of
          the main column, not of the whole window: the sidebar owns the
          top-left corner. */}
      <UpdateBanner />

      <main
        id="main-content"
        tabIndex={-1}
        className="relative min-w-0 flex-1 overflow-hidden"
      >
        {/* The tutorial companion's inert wrapper: the companion makes this
            subtree inert when its instructions cover the content on a compact
            layout. It wraps only the canvas + route children, so the companion
            itself (a sibling) stays interactive. */}
        <div ref={contentRegionRef} className="contents">
          {/* The canvas outlives the route. It used to be the route element for
            the workflows paths, so opening Settings unmounted it and coming back
            built a new ReactFlow from scratch — which reset the viewport and threw
            away unsaved node and edge edits, the same loss `DesktopSplit` describes
            for a pane that appears and disappears.

            `display` rather than `visibility`: ReactFlow's stylesheet sets
            `visibility: visible` on `.react-flow__node`, and the descendant wins
            that declaration — so under a hidden ancestor the nodes and their
            buttons stayed painted, focusable and announced behind the page.
            `display: none` cannot be overridden from below, and ReactFlow holds its
            transform across the round trip, so the viewport comes back exactly
            where it was left rather than refitting. */}
          {/* A canvas or page that fails to render costs the content area, not
            the nav, the sidebar or the agent dock's live sessions. */}
          <div
            className="absolute inset-0"
            style={isCanvasCovered ? { display: "none" } : undefined}
          >
            <ErrorBoundary name="canvas">
              <Workspace active={!isCanvasCovered} />
            </ErrorBoundary>
          </div>

          <ErrorBoundary name="page">{children}</ErrorBoundary>
        </div>

        <Suspense fallback={null}>
          <TutorialCompanionHost contentRef={contentRegionRef} />
        </Suspense>

        {/* Chrome over the main column, not the canvas: it reads the active
            tab's run and save state and reports it at one inset on every route.
            On a page route only the run is reported; the run-follow pill is
            moved up to stay clear of it. */}
        <StatusBar canvasVisible={!isCanvasCovered} />
      </main>
    </div>
  );

  return (
    // The agent-sessions subscription is mounted here rather than in `App`'s
    // shell route, so it covers every consumer of the nav section and the agent
    // panel by construction. It also survives navigation: the shell above is a
    // layout route, so this provider and the terminal's MessagePort under it are
    // created once per session rather than once per route.
    <AgentSessionsProvider>
      {/* Skip to main content link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:border focus:border-border focus:bg-surface-raised focus:px-4 focus:py-2 focus:text-text-primary focus:outline-2 focus:outline-(--aw-primary) focus:outline-offset-2 dark:focus:border-border-dark dark:focus:bg-surface-dark-raised dark:focus:text-text-primary-dark"
      >
        Skip to main content
      </a>

      <div className="flex flex-1 min-h-0 overflow-hidden bg-surface dark:bg-surface-dark">
        {isCompact ? (
          <CompactShell>{content}</CompactShell>
        ) : (
          <DesktopSplit>{content}</DesktopSplit>
        )}
      </div>

      <HorizontalDivider />

      <footer>
        <MainFooter />
      </footer>

      {/* App-wide, opened from the footer's version pill or the command
          palette; renders nothing while closed. */}
      <AboutDialog />
    </AgentSessionsProvider>
  );
}

/**
 * The content area under Tailwind's `md`, where there is no room for three
 * columns: the sidebar is always the rail, a section opens it as a drawer over
 * the canvas, and the agent becomes a drawer too.
 *
 * A sibling of `DesktopSplit`, and only one of the two is ever mounted. Both
 * used to sit in the DOM at once, toggled by `hidden md:flex`, so everything
 * inside `<main>` was instantiated twice — two canvases, two `WorkflowProvider`s,
 * two tab bars — and the agent terminal's `MessagePort`, which has exactly one
 * holder, went to the copy nobody could see.
 */
function CompactShell({ children }: { readonly children: ReactNode }) {
  const chrome = useSidebarChrome(true);
  const openSessionId = useOpenAgentSessionId();

  return (
    <>
      <SidebarDock chrome={chrome}>
        <Sidebar
          collapsed={chrome.collapsed}
          onToggleCollapsed={chrome.onToggle}
          onRevealSection={chrome.onRevealSection}
          {...(chrome.toggleLabel !== undefined && {
            toggleLabel: chrome.toggleLabel,
          })}
        />
      </SidebarDock>

      {/* Too narrow for a third column, so the agent takes the left drawer slot
          beside the rail — still anchored to the left edge, still beside the
          canvas rather than on top of it. The wrapper is deliberately
          unlabelled: `AgentDock` renders its own labelled <section>, and naming
          this too makes a screen reader announce the same region twice. */}
      {openSessionId !== null && (
        <aside
          style={{ top: "var(--aw-top-row)" }}
          className="fixed bottom-8 left-17 z-40 flex w-[min(22rem,calc(100vw-4.25rem))] flex-col overflow-hidden border border-border bg-surface-raised dark:border-border-dark dark:bg-surface-dark-raised"
        >
          <AgentDock />
        </aside>
      )}

      {children}
    </>
  );
}

/**
 * The desktop content area: the sidebar, the agent terminal, and the workspace,
 * as a fixed sidebar column plus a resizable two-pane split.
 *
 * The agent sits *between* the sidebar and the canvas rather than in a strip
 * below it. A column on the left reads as part of the app's own structure — the
 * same rail → list → content progression the rest of the layout already has —
 * and it leaves the canvas beside it rather than under it. Keeping the canvas
 * visible is the entire argument for wiring MCP into a launch: the agent edits
 * the workflow while you watch it happen.
 *
 * The sidebar is a plain flex column rather than an Allotment pane: its width is
 * fixed by the shell (248/68), and changing an Allotment pane's preferred size
 * required re-keying the whole split, which remounted the canvas and discarded
 * unsaved edits. The split is now keyed on nothing; the canvas keeps its mount
 * and absorbs the delta when the sidebar changes width.
 *
 * Every pane is mounted unconditionally and the agent pane is collapsed with
 * `visible` while nothing is open, rather than adding and removing it. React
 * reconciles by position, so a pane that appears and disappears shifts the
 * canvas pane's index and remounts the whole workspace subtree — which
 * discarded unsaved node and edge edits every time an agent was launched. A
 * hidden pane leaves the tree shape untouched, so opening or closing the panel
 * is an ordinary re-render. `DesktopSplit.test.tsx` guards exactly this.
 */
export function DesktopSplit({
  children,
}: {
  readonly children: ReactNode;
}) {
  const chrome = useSidebarChrome(false);
  const openSessionId = useOpenAgentSessionId();

  return (
    <>
      <SidebarDock chrome={chrome}>
        <Sidebar
          collapsed={chrome.collapsed}
          onToggleCollapsed={chrome.onToggle}
          onRevealSection={chrome.onRevealSection}
          {...(chrome.toggleLabel !== undefined && {
            toggleLabel: chrome.toggleLabel,
          })}
        />
      </SidebarDock>

      <Allotment className="min-w-0 flex-1" proportionalLayout={false}>
        {/* maxSize as well as minSize: a terminal that can be dragged to fill the
            window would hide the canvas it is supposed to be editing, and the
            column cannot be shrunk below a legible line of monospace.

            preferredSize is 0 while closed rather than a constant 420: Allotment
            applies every pane's preferredSize once at mount, before `visible`
            is, so a fixed 420 here reserved the width up front and then had
            nowhere to put it back once the pane collapsed — the canvas
            absorbed a permanent 64px deficit. */}
        <Allotment.Pane
          preferredSize={openSessionId !== null ? AGENT_PANE_PREFERRED : 0}
          minSize={AGENT_PANE_MIN}
          maxSize={AGENT_PANE_MAX}
          snap={false}
          priority={LayoutPriority.Low}
          visible={openSessionId !== null}
        >
          <AgentDock />
        </Allotment.Pane>

        {/* The only pane that gives up space. Without an explicit priority
            Allotment took the agent column's width out of the pane next to it;
            with the canvas as that pane, opening an agent now resizes the
            canvas rather than anything fixed. */}
        <Allotment.Pane priority={LayoutPriority.High}>
          {children}
        </Allotment.Pane>
      </Allotment>
    </>
  );
}

export default MainLayout;
