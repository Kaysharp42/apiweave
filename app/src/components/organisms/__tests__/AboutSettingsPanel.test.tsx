import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AppInfo } from "@shared/types/AppInfo";
import { AboutSettingsPanel } from "../AboutSettingsPanel";
import { diagnosticsText } from "../../../utils/aboutInfo";

const appBridge = vi.hoisted(() => ({
  info: vi.fn(),
  revealDataFolder: vi.fn(),
}));

vi.mock("../../../utils/apiweaveClient", () => ({
  apiweave: { app: appBridge },
}));

const INFO: AppInfo = {
  version: "1.0.0",
  electron: "44.10.1",
  chromium: "142.0.0.0",
  node: "22.12.0",
  platform: "win32",
  arch: "x64",
  osVersion: "10.0.22631",
  dataFolder: "C:\\Users\\test\\AppData\\Roaming\\APIWeave",
};

beforeEach(() => {
  appBridge.info.mockReset().mockResolvedValue(INFO);
  appBridge.revealDataFolder.mockReset().mockResolvedValue(null);
});

describe("AboutSettingsPanel", () => {
  it("renders the version and platform main returned", async () => {
    render(<AboutSettingsPanel />);

    expect(await screen.findByText(/v1\.0\.0/)).toBeInTheDocument();
    expect(screen.getByText("44.10.1")).toBeInTheDocument();
    expect(
      screen.getByText("Windows (x64) · 10.0.22631"),
    ).toBeInTheDocument();
    expect(screen.getByText(INFO.dataFolder)).toBeInTheDocument();
  });

  it("prints APIWeave once: the card title, not a second logo and name", async () => {
    const { container } = render(<AboutSettingsPanel />);
    await screen.findByText(/v1\.0\.0/);

    expect(
      screen.getByRole("heading", { name: "APIWeave" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("APIWeave")).toHaveLength(1);
    expect(container.querySelector('img[src="/apiweave.png"]')).toBeNull();
    // The version line stays: it is the only place the page shows a version.
    expect(screen.getByText(/v1\.0\.0 · local-first API workflows/)).toBeInTheDocument();
  });

  it("copies the diagnostics block from the card footer", async () => {
    const user = userEvent.setup();
    render(<AboutSettingsPanel />);
    await screen.findByText(INFO.dataFolder);

    await user.click(
      screen.getByRole("button", { name: "Copy diagnostics" }),
    );

    await waitFor(async () => {
      expect(await navigator.clipboard.readText()).toBe(diagnosticsText(INFO));
    });
    expect(
      screen.getByRole("button", { name: "Copied" }),
    ).toBeInTheDocument();
  });

  it("explains a failed read instead of showing empty rows", async () => {
    appBridge.info.mockRejectedValue(new Error("no bridge"));
    render(<AboutSettingsPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent("no bridge");
  });
});
