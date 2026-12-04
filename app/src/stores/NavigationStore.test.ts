import { beforeEach, describe, expect, it } from "vitest";
import useNavigationStore from "./NavigationStore";

const STORAGE_KEY = "apiweave:v1:navigation";

function persisted(): { state: { collapseNavBar?: boolean } } | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw === null ? null : (JSON.parse(raw) as { state: { collapseNavBar?: boolean } });
}

describe("NavigationStore persistence", () => {
  beforeEach(() => {
    localStorage.clear();
    useNavigationStore.setState({
      collapseNavBar: false,
      selectedNavVal: "workflows",
      sidebarOverlayOpen: false,
    });
  });

  // The sidebar's collapsed state is the one navigation field a user chooses
  // once and expects to keep; the section and the overlay are per-session.
  it("persists the user's collapse choice and nothing else", () => {
    useNavigationStore.getState().toggleNavBarCollapse();

    expect(useNavigationStore.getState().collapseNavBar).toBe(true);
    expect(persisted()?.state).toEqual({ collapseNavBar: true });

    useNavigationStore.getState().setNavState("projects");
    useNavigationStore.getState().setSidebarOverlayOpen(true);

    expect(persisted()?.state).toEqual({ collapseNavBar: true });
  });

  it("does not write a collapse the viewport forced", () => {
    // The auto-rail lives in `useSidebarChrome` and never touches this store;
    // this asserts the contract the hook relies on.
    useNavigationStore.getState().setSidebarOverlayOpen(true);

    expect(persisted()?.state ?? { collapseNavBar: false }).toEqual({
      collapseNavBar: false,
    });
  });
});
