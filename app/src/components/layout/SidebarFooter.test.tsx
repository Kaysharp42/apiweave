import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarFooter } from "./SidebarFooter";
import { AppContext } from "../../contexts/AppContext";
import useAboutStore from "../../stores/AboutStore";
import {
  installGitBridge,
  trackedStatus,
  untrackedStatus,
} from "../../__tests__/gitFixtures";

vi.mock("../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentOrg: { slug: "personal" },
    currentWorkspace: { workspaceId: "ws-1", slug: "personal" },
  }),
}));

beforeEach(() => {
  useAboutStore.setState({ isOpen: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderFooter(collapsed = false) {
  const setThemePreference = vi.fn();
  render(
    <AppContext.Provider
      value={{
        darkMode: false,
        themePreference: "system",
        setThemePreference,
        autoSaveEnabled: true,
        setAutoSaveEnabled: vi.fn(),
      }}
    >
      <MemoryRouter initialEntries={["/personal/personal/workflows"]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <SidebarFooter collapsed={collapsed} />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </AppContext.Provider>,
  );
  return { setThemePreference };
}

describe("SidebarFooter About entry", () => {
  it("keeps the version and opens About from it", async () => {
    const user = userEvent.setup();
    renderFooter();

    expect(screen.getByText(/^v\d/)).toBeInTheDocument();
    // The project's GitHub link moved into About.
    expect(
      screen.queryByRole("link", { name: "View on GitHub" }),
    ).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /^v\d.*, About APIWeave$/ }),
    );

    expect(useAboutStore.getState().isOpen).toBe(true);
  });

  it("no longer repeats the run status the floating bar owns", () => {
    renderFooter();

    expect(screen.queryByText("Running…")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Last run/)).not.toBeInTheDocument();
  });

  it("opens About from the rail's icon after Tutorials", async () => {
    const user = userEvent.setup();
    renderFooter(true);

    await user.click(
      screen.getByRole("button", { name: /^About APIWeave \(v/ }),
    );

    expect(useAboutStore.getState().isOpen).toBe(true);
  });
});

describe("SidebarFooter tutorial entry", () => {
  it("exposes an accessible Tutorials action", () => {
    renderFooter();
    expect(
      screen.getByRole("button", { name: "Tutorials" }),
    ).toBeInTheDocument();
  });

  it("navigates to the workspace tutorials route", async () => {
    const user = userEvent.setup();
    renderFooter();

    await user.click(screen.getByRole("button", { name: "Tutorials" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/tutorials",
    );
  });

  it("leaves auto-save to App Settings rather than a second Save button", () => {
    renderFooter();
    expect(
      screen.queryByRole("button", { name: /auto-save/i }),
    ).not.toBeInTheDocument();
  });

  it("names the current theme on the theme menu's trigger", () => {
    renderFooter();
    expect(
      screen.getByRole("button", { name: "Theme: Follow system" }),
    ).toBeInTheDocument();
  });

  it("offers all eight themes as a single choice and picks one", async () => {
    const user = userEvent.setup();
    const { setThemePreference } = renderFooter();

    await user.click(screen.getByRole("button", { name: "Theme: Follow system" }));

    // Every theme is one click from anywhere in the app, not just light/dark,
    // and the list is one radiogroup, not eight independent toggles.
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    for (const [label, checked] of [
      ["Follow system", true],
      ["Light", false],
      ["Dark", false],
      ["OLED", false],
      ["Mono", false],
      ["Catppuccin Frappé", false],
      ["Catppuccin Macchiato", false],
      ["Catppuccin Mocha", false],
    ] as const) {
      expect(screen.getByRole("radio", { name: label })).toHaveAttribute(
        "aria-checked",
        String(checked),
      );
    }

    await user.click(screen.getByRole("radio", { name: "Catppuccin Mocha" }));

    expect(setThemePreference).toHaveBeenCalledWith("catppuccin-mocha");
  });
});

describe("SidebarFooter sync status", () => {
  it("shows the current workspace's sync state when it is tracked", async () => {
    installGitBridge(trackedStatus({ uncommitted: true }));
    renderFooter();

    expect(
      await screen.findByRole("button", {
        name: "Version history: Uncommitted changes",
      }),
    ).toBeInTheDocument();
  });

  it("shows none for a workspace that is not tracked", async () => {
    const { bridge } = installGitBridge(untrackedStatus);
    renderFooter();

    await vi.waitFor(() => expect(bridge.status).toHaveBeenCalledWith("ws-1"));
    expect(
      screen.queryByRole("button", { name: /^Version history/ }),
    ).toBeNull();
  });

  it("follows its workspace through the one shared status feed", async () => {
    const { bridge, subscriptions } = installGitBridge(trackedStatus());
    renderFooter();

    await screen.findByRole("button", { name: "Version history: Synced" });
    // The accounts menu reads the same feed, but does not repeat the sync state.
    expect(
      screen.getByRole("button", { name: "Git accounts" }),
    ).toBeInTheDocument();
    expect(bridge.status).toHaveBeenCalledTimes(1);
    expect(subscriptions()).toBe(1);
  });
});

describe("SidebarFooter rail", () => {
  it("keeps sync, accounts, theme and Tutorials reachable as icon buttons", async () => {
    installGitBridge(trackedStatus());
    renderFooter(true);

    expect(await screen.findByRole("button", { name: "Version history: Synced" }))
      .toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Git accounts" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Theme: Follow system" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Tutorials" }),
    ).toBeInTheDocument();
  });

  it("still navigates to Tutorials from the rail", async () => {
    const user = userEvent.setup();
    renderFooter(true);

    await user.click(screen.getByRole("button", { name: "Tutorials" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/tutorials",
    );
  });

  it("keeps the sync control when the workspace is untracked", async () => {
    installGitBridge(untrackedStatus);
    renderFooter(true);

    expect(
      screen.queryByRole("button", { name: /^Version history/ }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Tutorials" })).toBeInTheDocument();
  });
});
