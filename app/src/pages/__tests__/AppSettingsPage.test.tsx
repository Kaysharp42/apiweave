import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router";
import { render, screen } from "@testing-library/react";
import { AppSettingsPage } from "../AppSettingsPage";

// The panels talk to main over IPC; this page's job is only picking one.
vi.mock("../../components/organisms/AboutSettingsPanel", () => ({
  AboutSettingsPanel: () => <div>about panel</div>,
}));
vi.mock("../../components/organisms/AgentsSettingsPanel", () => ({
  AgentsSettingsPanel: () => <div>agents panel</div>,
}));
vi.mock("../../components/organisms/AppearanceSettingsPanel", () => ({
  AppearanceSettingsPanel: () => <div>appearance panel</div>,
}));
vi.mock("../../components/organisms/BackgroundSettingsPanel", () => ({
  BackgroundSettingsPanel: () => <div>background panel</div>,
}));
vi.mock("../../components/organisms/CanvasSettingsPanel", () => ({
  CanvasSettingsPanel: () => <div>canvas panel</div>,
}));
vi.mock("../../components/organisms/SetupChecklist", () => ({
  SetupChecklist: () => <div>setup checklist</div>,
}));
vi.mock("../../components/organisms/GitAccountsSettingsPanel", () => ({
  GitAccountsSettingsPanel: () => <div>git accounts panel</div>,
}));
vi.mock("../../components/organisms/McpSetupPanel", () => ({
  McpSetupPanel: () => <div>mcp panel</div>,
}));
vi.mock("../../components/organisms/NetworkSettingsPanel", () => ({
  NetworkSettingsPanel: () => <div>network panel</div>,
}));
vi.mock("../../components/organisms/UpdateSettingsPanel", () => ({
  UpdateSettingsPanel: () => <div>updates panel</div>,
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/:orgSlug/:workspaceSlug/settings/:section"
          element={<AppSettingsPage />}
        />
        <Route
          path="/:orgSlug/:workspaceSlug/settings/environments"
          element={<div>environments page</div>}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AppSettingsPage", () => {
  it.each([
    ["about", "About", "about panel"],
    ["agents", "Agents", "agents panel"],
    ["appearance", "Appearance", "appearance panel"],
    ["background", "Background", "background panel"],
    ["canvas", "Canvas", "canvas panel"],
    ["getting-started", "Getting started", "setup checklist"],
    ["git-accounts", "Git accounts", "git accounts panel"],
    ["mcp-server", "MCP server", "mcp panel"],
    ["network", "Network", "network panel"],
    ["updates", "Updates", "updates panel"],
  ])("renders %s as a page", async (section, heading, panel) => {
    renderAt(`/personal/personal/settings/${section}`);

    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(await screen.findByText(panel)).toBeInTheDocument();
  });

  it.each(["nope", "private-networks", "constructor"])(
    "sends the removed or unknown %s section to Environments",
    (section) => {
      renderAt(`/personal/personal/settings/${section}`);

      expect(screen.getByText("environments page")).toBeInTheDocument();
    },
  );
});
