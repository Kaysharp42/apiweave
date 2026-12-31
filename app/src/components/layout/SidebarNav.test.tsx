import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MemoryRouter,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarNav } from "./SidebarNav";
import { WorkspacePageRoute } from "./WorkspacePageRoute";
import { UpdateStatusProvider } from "../../contexts/UpdateStatusContext";
import useNavigationStore from "../../stores/NavigationStore";
import useTabStore from "../../stores/TabStore";
import type { UpdateStatus } from "@shared/types/UpdateStatus";

const workspaceContext = vi.hoisted(() => ({
  currentOrg: { slug: "personal" },
  currentWorkspace: { slug: "personal", workspaceId: "ws-personal" } as {
    slug: string;
    workspaceId?: string;
  } | null,
}));

vi.mock("../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentOrg: workspaceContext.currentOrg,
    currentWorkspace: workspaceContext.currentWorkspace,
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

interface RenderOptions {
  readonly entry?: string;
  readonly collapsed?: boolean;
  readonly onToggleCollapsed?: () => void;
  readonly onRevealSection?: () => void;
  readonly toggleLabel?: string;
}

/**
 * The nav reads its update marker from the shared context, so every case needs
 * the provider that owns the one IPC subscription.
 */
function renderNav({
  entry = "/personal/personal/workflows",
  collapsed = false,
  onToggleCollapsed = () => undefined,
  onRevealSection = () => undefined,
  toggleLabel,
}: RenderOptions = {}) {
  render(
    <UpdateStatusProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <SidebarNav
                  collapsed={collapsed}
                  onToggleCollapsed={onToggleCollapsed}
                  onRevealSection={onRevealSection}
                  {...(toggleLabel !== undefined && { toggleLabel })}
                />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </UpdateStatusProvider>,
  );
}

describe("SidebarNav settings navigation", () => {
  beforeEach(() => {
    act(() =>
      useNavigationStore.setState({
        selectedNavVal: "workflows",
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
    workspaceContext.currentWorkspace = {
      slug: "personal",
      workspaceId: "ws-personal",
    };
  });

  it("lands on Home from settings using the route workspace slug while context is still loading", async () => {
    const user = userEvent.setup();
    workspaceContext.currentWorkspace = null;
    renderNav({ entry: "/personal/personal/settings/environments" });

    await user.click(screen.getByRole("button", { name: "Workflows" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/home",
    );
    workspaceContext.currentWorkspace = {
      slug: "personal",
      workspaceId: "ws-personal",
    };
  });

  it("lands on Home from settings without falling onto the malformed workflows slug", async () => {
    const user = userEvent.setup();
    workspaceContext.currentWorkspace = null;
    renderNav({ entry: "/personal/personal/settings/environments" });

    await user.click(screen.getByRole("button", { name: "Agents" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/home",
    );
    workspaceContext.currentWorkspace = {
      slug: "personal",
      workspaceId: "ws-personal",
    };
  });

  it("routes Settings to workspace environments", async () => {
    const user = userEvent.setup();
    renderNav();

    await user.click(screen.getByRole("button", { name: "Settings" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/settings/environments",
    );
  });

  it("leaves the tutorial route from the Workflows section", async () => {
    const user = userEvent.setup();
    renderNav({ entry: "/personal/personal/tutorials" });

    await user.click(screen.getByRole("button", { name: "Workflows" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/home",
    );
  });

  it("opens Home as a page, without revealing the rail's overlay, and keeps Workflows on Home when no tab is open", async () => {
    const user = userEvent.setup();
    const onRevealSection = vi.fn();
    renderNav({ collapsed: true, onRevealSection });

    await user.click(screen.getByRole("button", { name: "Home" }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/personal/personal/home");
    expect(useNavigationStore.getState().selectedNavVal).toBe("home");
    expect(onRevealSection).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/personal/personal/home");
    expect(useNavigationStore.getState().selectedNavVal).toBe("workflows");
  });

  it("shows the canvas when Workflows is clicked from Home with a tab open", async () => {
    const user = userEvent.setup();
    useTabStore.setState({
      tabs: [
        {
          id: "wf-1",
          workflowId: "wf-1",
          workspaceId: "ws-personal",
          name: "Flow",
          isDirty: false,
        },
      ],
      activeTabIdByWorkspace: { "ws-personal": "wf-1" },
    });
    renderNav({ entry: "/personal/personal/home" });

    await user.click(screen.getByRole("button", { name: "Workflows" }));
    expect(screen.getByTestId("location-probe").textContent).toBe("/personal/personal/workflows");
    useTabStore.setState({ tabs: [], activeTabIdByWorkspace: {} });
  });

  it("leaves a tutorial lesson route from the Projects section", async () => {
    const user = userEvent.setup();
    renderNav({ entry: "/personal/personal/tutorials/sse" });

    await user.click(screen.getByRole("button", { name: "Projects" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/home",
    );
  });

  it("keeps the chosen section when Projects opens Home from Settings", async () => {
    const user = userEvent.setup();
    render(
      <UpdateStatusProvider>
        <MemoryRouter
          initialEntries={["/personal/personal/settings/environments"]}
        >
          <Routes>
            <Route
              element={
                <>
                  <SidebarNav
                    collapsed={false}
                    onToggleCollapsed={() => undefined}
                    onRevealSection={() => undefined}
                  />
                  <Outlet />
                  <LocationProbe />
                </>
              }
            >
              <Route
                path="/personal/personal/settings/environments"
                element={
                  <WorkspacePageRoute>
                    <div />
                  </WorkspacePageRoute>
                }
              />
              <Route
                path="/personal/personal/home"
                element={
                  <WorkspacePageRoute navState="home">
                    <div />
                  </WorkspacePageRoute>
                }
              />
            </Route>
          </Routes>
        </MemoryRouter>
      </UpdateStatusProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Projects" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/home",
    );
    expect(useNavigationStore.getState().selectedNavVal).toBe("projects");

    await user.click(screen.getByRole("button", { name: "Home" }));
    expect(useNavigationStore.getState().selectedNavVal).toBe("home");
  });
});

describe("SidebarNav active item", () => {
  beforeEach(() => {
    act(() =>
      useNavigationStore.setState({
        selectedNavVal: "workflows",
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
  });

  it("marks the current section with aria-current and the lit plate", () => {
    renderNav();

    const active = screen.getByRole("button", { name: "Workflows" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(active).toHaveClass("bg-surface-raised");
    expect(active).toHaveClass("shadow-lit");
    expect(active.querySelector("svg")).toHaveClass("text-primary");

    const inactive = screen.getByRole("button", { name: "Projects" });
    expect(inactive).not.toHaveAttribute("aria-current");
    expect(inactive).toHaveClass("text-text-secondary");
  });

  it("moves the active plate when another section is chosen", async () => {
    const user = userEvent.setup();
    renderNav();

    await user.click(screen.getByRole("button", { name: "Projects" }));

    expect(
      screen.getByRole("button", { name: "Projects" }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("button", { name: "Workflows" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("keeps every label accessible and drops the visible text in the rail", () => {
    renderNav({ collapsed: true });

    const workflows = screen.getByRole("button", { name: "Workflows" });
    expect(workflows.querySelector("span")).toBeNull();
    expect(screen.getByRole("button", { name: "Projects" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agents" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  });

  it("reveals the section's sidebar in the rail without touching the collapse preference", async () => {
    const user = userEvent.setup();
    const onToggleCollapsed = vi.fn();
    const onRevealSection = vi.fn();
    renderNav({ collapsed: true, onToggleCollapsed, onRevealSection });

    await user.click(screen.getByRole("button", { name: "Agents" }));

    expect(onRevealSection).toHaveBeenCalledTimes(1);
    expect(onToggleCollapsed).not.toHaveBeenCalled();
    // Selecting a section never writes the persisted preference.
    expect(useNavigationStore.getState().collapseNavBar).toBe(false);
  });

  it("navigates to Settings in the rail without opening the overlay", async () => {
    const user = userEvent.setup();
    const onToggleCollapsed = vi.fn();
    const onRevealSection = vi.fn();
    renderNav({ collapsed: true, onToggleCollapsed, onRevealSection });

    await user.click(screen.getByRole("button", { name: "Settings" }));

    expect(screen.getByTestId("location-probe").textContent).toBe(
      "/personal/personal/settings/environments",
    );
    expect(onRevealSection).not.toHaveBeenCalled();
    expect(onToggleCollapsed).not.toHaveBeenCalled();
  });

  it("offers Collapse in the column and a named Expand control in the rail", async () => {
    const user = userEvent.setup();
    const onToggleCollapsed = vi.fn();

    const { unmount } = render(
      <UpdateStatusProvider>
        <MemoryRouter initialEntries={["/personal/personal/workflows"]}>
          <Routes>
            <Route
              path="*"
              element={
                <SidebarNav
                  collapsed={false}
                  onToggleCollapsed={onToggleCollapsed}
                  onRevealSection={() => undefined}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </UpdateStatusProvider>,
    );

    await user.click(
      screen.getByRole("button", { name: "Collapse navigation" }),
    );
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    unmount();

    renderNav({ collapsed: true, onToggleCollapsed });
    await user.click(
      screen.getByRole("button", { name: "Expand navigation" }),
    );
    expect(onToggleCollapsed).toHaveBeenCalledTimes(2);
  });
});

/**
 * Settings > Updates is the only screen that shows the update flow, so the
 * nav marker is the sole thing that tells a user on a platform that can't
 * self-install (macOS, deb/rpm/pacman) that a release exists at all.
 */
describe("SidebarNav update marker", () => {
  const baseStatus: UpdateStatus = {
    state: "idle",
    currentVersion: "0.6.3",
    latestVersion: null,
    releaseUrl: null,
    downloadProgressPercent: null,
    supportsAutoInstall: false,
    policy: "notify",
    lastCheckedAt: null,
    error: null,
  };

  beforeEach(() => {
    act(() =>
      useNavigationStore.setState({
        selectedNavVal: "workflows",
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
  });

  function installBridge(initial: UpdateStatus) {
    const listeners = new Set<(status: UpdateStatus) => void>();
    (window as unknown as Record<string, unknown>)["__APIWEAVE_UPDATES__"] = {
      getStatus: () => Promise.resolve(initial),
      check: () => Promise.resolve(initial),
      download: () => Promise.resolve(initial),
      setPolicy: () => Promise.resolve(initial),
      restartAndInstall: () => Promise.resolve(),
      openReleasePage: () => Promise.resolve(),
      openLogFile: () => Promise.resolve(),
      onStatusChanged: (callback: (status: UpdateStatus) => void) => {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
    };
    return {
      push: (status: UpdateStatus) => {
        for (const listener of listeners) listener(status);
      },
    };
  }

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)[
      "__APIWEAVE_UPDATES__"
    ];
  });

  it("leaves the Settings label untouched when nothing is pending", async () => {
    installBridge(baseStatus);
    renderNav();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy(),
    );
  });

  it("marks Settings when a release is available for manual download", async () => {
    installBridge({ ...baseStatus, state: "available", latestVersion: "0.7.0" });
    renderNav();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Settings (update available)" }),
      ).toBeTruthy(),
    );
  });

  it("marks Settings when an update is downloaded and waiting on a restart", async () => {
    installBridge({
      ...baseStatus,
      state: "downloaded",
      latestVersion: "0.7.0",
      supportsAutoInstall: true,
    });
    renderNav();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Settings (update available)" }),
      ).toBeTruthy(),
    );
  });

  it("picks up the silent startup check pushed from main after mount", async () => {
    const bridge = installBridge(baseStatus);
    renderNav();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy(),
    );

    act(() => {
      bridge.push({ ...baseStatus, state: "available", latestVersion: "0.7.0" });
    });

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Settings (update available)" }),
      ).toBeTruthy(),
    );
  });

  it("does not mark Settings while a background download is still running", async () => {
    installBridge({
      ...baseStatus,
      state: "downloading",
      latestVersion: "0.7.0",
      downloadProgressPercent: 40,
      supportsAutoInstall: true,
    });
    renderNav();

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy(),
    );
  });
});
