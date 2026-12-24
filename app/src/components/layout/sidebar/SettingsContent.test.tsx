import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsContent } from "./SettingsContent";
import { UpdateStatusProvider } from "../../../contexts/UpdateStatusContext";
import useOnboardingStore from "../../../stores/OnboardingStore";

const workspaceContext = vi.hoisted(() => ({
  currentOrg: null as { slug?: string } | null,
  currentWorkspace: null as { slug?: string } | null,
}));

vi.mock("../../../contexts/WorkspaceContext", () => ({
  useWorkspace: () => ({
    currentOrg: workspaceContext.currentOrg,
    currentWorkspace: workspaceContext.currentWorkspace,
  }),
}));

describe("SettingsContent workspace routes", () => {
  it("uses the route workspace slug when context is still loading", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onSwitchNav = vi.fn();

    render(
      // The panel shows the update marker, so it reads the shared context that
      // owns the one IPC subscription.
      <UpdateStatusProvider>
        <MemoryRouter
          initialEntries={["/personal/personal/settings/environments"]}
        >
          <Routes>
            <Route
              path="/:orgSlug/:workspaceSlug/settings/environments"
              element={
                <SettingsContent
                  onNavigate={onNavigate}
                  onSwitchNav={onSwitchNav}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </UpdateStatusProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Projects/i }));
    expect(onSwitchNav).toHaveBeenCalledWith("projects");
    expect(onNavigate).toHaveBeenCalledWith("/personal/personal/workflows");

    await user.click(screen.getByRole("button", { name: /Environments/i }));
    expect(onNavigate).toHaveBeenCalledWith(
      "/personal/personal/settings/environments",
    );

    await user.click(screen.getByRole("button", { name: /Secrets/i }));
    expect(onNavigate).toHaveBeenCalledWith(
      "/personal/personal/settings/secrets",
    );
  });

  // Every app-scoped row used to open a dialog over whatever page was already
  // showing. They are pages now, so the sidebar only ever navigates.
  // Anchored: "MCP server / Let agents drive your workflows" also contains
  // "agents", so an unanchored /Agents/i matches two rows.
  it.each([
    [/^Agents/, "/personal/personal/settings/agents"],
    [/^Appearance/, "/personal/personal/settings/appearance"],
    [/^MCP server/, "/personal/personal/settings/mcp-server"],
    [/^Updates/, "/personal/personal/settings/updates"],
    [/^About/, "/personal/personal/settings/about"],
  ])("navigates to %s", async (name, path) => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();

    render(
      <UpdateStatusProvider>
        <MemoryRouter initialEntries={["/personal/personal/settings/agents"]}>
          <Routes>
            <Route
              path="/:orgSlug/:workspaceSlug/settings/:section"
              element={
                <SettingsContent
                  onNavigate={onNavigate}
                  onSwitchNav={vi.fn()}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      </UpdateStatusProvider>,
    );

    await user.click(screen.getByRole("button", { name }));
    expect(onNavigate).toHaveBeenCalledWith(path);
  });
});

describe("SettingsContent current page", () => {
  /** The sidebar's own click handler navigates for real, so the route updates. */
  function RoutedSettingsContent() {
    const navigate = useNavigate();
    return (
      <SettingsContent onNavigate={navigate} onSwitchNav={vi.fn()} />
    );
  }

  function renderAt(entry: string) {
    render(
      <UpdateStatusProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route
              path="/:orgSlug/:workspaceSlug/settings/:section/*"
              element={<RoutedSettingsContent />}
            />
          </Routes>
        </MemoryRouter>
      </UpdateStatusProvider>,
    );
  }

  it("marks the current section, and only the current section, as the page", () => {
    renderAt("/personal/personal/settings/environments");

    const environments = screen.getByRole("button", {
      name: /^Environments/,
    });
    expect(environments).toHaveAttribute("aria-current", "page");
    expect(environments).toHaveClass("bg-surface-raised");
    expect(environments).toHaveClass("shadow-lit");
    expect(environments.querySelector("svg")).toHaveClass("text-primary");

    // The other workspace rows and the app rows (About is slice K's) do not.
    for (const name of [
      /^Projects/,
      /^Secrets/,
      /^Version history/,
      /^About/,
      /^Appearance/,
      /^MCP server/,
    ]) {
      expect(screen.getByRole("button", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });

  it("marks an app settings page in any workspace, trailing slash or not", () => {
    renderAt("/acme/team/settings/about/");

    expect(screen.getByRole("button", { name: /^About/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getAllByRole("button").filter((b) => b.hasAttribute("aria-current")),
    ).toHaveLength(1);
  });

  it("lists Appearance and marks it current on its page", () => {
    renderAt("/personal/personal/settings/appearance");

    const appearance = screen.getByRole("button", { name: /^Appearance/ });
    expect(appearance).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("button", { name: /^Canvas/ }),
    ).not.toHaveAttribute("aria-current");
  });

  it("keeps Updates lit on What's new and counts the settings saved for later", () => {
    useOnboardingStore.setState({
      onboarding: {
        setupPending: false,
        release: null,
        savedSettings: ["storage.retention", "a.removed.setting"],
      },
    });
    renderAt("/personal/personal/settings/updates/whats-new");

    expect(
      screen.getByRole("button", { name: /^Updates.*1 setting saved for later/ }),
    ).toHaveAttribute("aria-current", "page");
    useOnboardingStore.setState({ onboarding: null });
  });

  it("moves the marker when the settings route changes", async () => {
    const user = userEvent.setup();
    renderAt("/personal/personal/settings/environments");

    await user.click(screen.getByRole("button", { name: /^Secrets/ }));

    expect(screen.getByRole("button", { name: /^Secrets/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("button", { name: /^Environments/ }),
    ).not.toHaveAttribute("aria-current");
  });
});
