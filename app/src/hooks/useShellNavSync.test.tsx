import { useEffect, type ReactNode } from "react";
import { act, render } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import useNavigationStore from "../stores/NavigationStore";
import type { NavSection } from "../types/NavSection";
import { useShellNavSync } from "./useShellNavSync";

vi.mock("../stores/SidebarStore", () => {
  const state = {
    activeWorkspaceId: null,
    workflows: [],
    allWorkflows: [],
    refreshAll: vi.fn(),
  };
  const store = (selector: (value: typeof state) => unknown) => selector(state);
  return { default: Object.assign(store, { getState: () => state }) };
});

function Shell(): ReactNode {
  useShellNavSync();
  return <Outlet />;
}

/** What `WorkspacePageRoute` does: a page claims its section when it opens. */
function Page({ section }: { section: NavSection }): ReactNode {
  useEffect(() => {
    useNavigationStore.getState().setNavState(section);
  }, [section]);
  return null;
}

const selected = () => useNavigationStore.getState().selectedNavVal;

beforeEach(() => useNavigationStore.getState().setNavState("home"));

it("keeps Settings selected when a link on Home opens a settings page, and lets go when it is left", async () => {
  const router = createMemoryRouter(
    [
      {
        element: <Shell />,
        children: [
          { path: "/p/p/home", element: <Page section="home" /> },
          {
            path: "/p/p/settings/updates",
            element: <Page key="settings" section="settings" />,
          },
          { path: "/p/p/workflows", element: null },
        ],
      },
    ],
    { initialEntries: ["/p/p/home"] },
  );
  render(<RouterProvider router={router} />);
  expect(selected()).toBe("home");

  await act(() => router.navigate("/p/p/settings/updates"));
  expect(selected()).toBe("settings");

  await act(() => router.navigate("/p/p/workflows"));
  expect(selected()).toBe("workflows");
});
