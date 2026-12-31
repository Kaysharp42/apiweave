import { useEffect, useLayoutEffect } from "react";
import { useLocation } from "react-router";
import { PageRouteFrame } from "./PageRouteFrame";
import useNavigationStore from "../../stores/NavigationStore";
import useCanvasSurfaceStore from "../../stores/CanvasSurfaceStore";
import type { NavSection } from "../../types/NavSection";
import type { WorkspacePageRouteProps } from "../../types/WorkspacePageRouteProps";

function navSectionFromState(state: unknown): NavSection | null {
  if (typeof state !== "object" || state === null || !("section" in state)) {
    return null;
  }
  switch (state.section) {
    case "home":
    case "workflows":
    case "projects":
    case "agents":
    case "settings":
      return state.section;
    default:
      return null;
  }
}

/**
 * A page that sits over the canvas: the settings pages and a project's page.
 *
 * It owns the two things a page has to say for itself now that the shell
 * outlives the route:
 *
 * - **Its nav section.** A sidebar choice that lands on Home carries the
 *   section it chose in the location state, so the page claims that one
 *   instead of Home. `MainLayout` still owns the way back out — it drops
 *   "settings" or "home" as soon as the path stops being one of those routes.
 * - **That the canvas is covered.** `MainLayout` keeps one canvas mounted for
 *   the whole session; this is what tells it to stand down. `useLayoutEffect`
 *   rather than `useEffect` so the canvas is hidden in the same commit that
 *   paints this surface, with no frame showing both.
 *
 * The surface is absolute and opaque so the canvas keeps its own box underneath
 * and never sees a resize — see the note on `content` in `MainLayout` and on
 * `PageRouteFrame`, which also mounts the ASCII field for page routes only.
 */
export function WorkspacePageRoute({
  children,
  navState = "settings",
}: WorkspacePageRouteProps) {
  const location = useLocation();
  const setNavState = useNavigationStore((state) => state.setNavState);
  const setCovered = useCanvasSurfaceStore((state) => state.setCovered);

  useEffect(() => {
    setNavState(navSectionFromState(location.state) ?? navState);
  }, [setNavState, navState, location.state]);

  useLayoutEffect(() => {
    setCovered(true);
    return () => setCovered(false);
  }, [setCovered]);

  return <PageRouteFrame>{children}</PageRouteFrame>;
}
