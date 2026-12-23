import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { INSTALL_FIREFOX_COMMAND } from "@shared/browser/playwright_version";
import { BrowserSettingsPanel } from "../BrowserSettingsPanel";
import { browser } from "../../../utils/apiweaveClient";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../../utils/apiweaveClient", () => ({
  browser: { getSettings: vi.fn(), setSettings: vi.fn(), listInstalled: vi.fn() },
}));

describe("BrowserSettingsPanel", () => {
  beforeEach(() => {
    vi.mocked(browser.getSettings).mockResolvedValue({ showBrowser: false });
    vi.mocked(browser.setSettings).mockImplementation(async (settings) => settings);
    vi.mocked(browser.listInstalled).mockReset();
    vi.mocked(browser.listInstalled).mockResolvedValue(["msedge"]);
  });

  it("checks installed browsers on mount without forcing", async () => {
    render(<BrowserSettingsPanel />);

    await screen.findByRole("button", { name: /^Browser:/ });
    expect(browser.listInstalled).toHaveBeenCalledWith();
  });

  it("re-checks with force when Check again is clicked", async () => {
    const user = userEvent.setup();
    render(<BrowserSettingsPanel />);

    const button = await screen.findByRole("button", { name: "Check again" });
    await user.click(button);

    expect(browser.listInstalled).toHaveBeenLastCalledWith(true);
  });

  it("names the browser Automatic picks and marks the ones that did not start", async () => {
    const user = userEvent.setup();
    render(<BrowserSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: /^Browser:/ }));

    expect(
      screen.getByRole("option", { name: "Automatic (Microsoft Edge)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Google Chrome (not found)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Microsoft Edge" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Playwright Firefox (not found)" }),
    ).toBeInTheDocument();
  });

  it("does not let Firefox become Automatic and warns when only Firefox is installed", async () => {
    const user = userEvent.setup();
    vi.mocked(browser.listInstalled).mockResolvedValue(["firefox"]);
    render(<BrowserSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: /^Browser:/ }));

    expect(
      screen.getByRole("option", { name: "Automatic (none found)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Playwright Firefox" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/No supported browser was found/)).toBeInTheDocument();
  });

  it("shows the install command when Playwright Firefox is chosen but missing", async () => {
    vi.mocked(browser.getSettings).mockResolvedValue({
      showBrowser: false,
      channel: "firefox",
    });
    render(<BrowserSettingsPanel />);

    expect(
      await screen.findByText(/Playwright Firefox did not start on this machine/),
    ).toBeInTheDocument();
    expect(screen.getByText(INSTALL_FIREFOX_COMMAND)).toBeInTheDocument();
  });

  it("saves a chosen browser and the window toggle as soon as they change", async () => {
    const user = userEvent.setup();
    render(<BrowserSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: /^Browser:/ }));
    await user.click(screen.getByRole("option", { name: "Microsoft Edge" }));
    expect(browser.setSettings).toHaveBeenLastCalledWith({
      showBrowser: false,
      channel: "msedge",
    });

    await user.click(screen.getByLabelText("Show the browser during runs"));
    expect(browser.setSettings).toHaveBeenLastCalledWith({
      showBrowser: true,
      channel: "msedge",
    });

    await user.click(screen.getByRole("button", { name: /^Browser:/ }));
    await user.click(screen.getByRole("option", { name: /^Automatic/ }));
    expect(browser.setSettings).toHaveBeenLastCalledWith({ showBrowser: true });
  });

  it("warns when the chosen browser did not start here", async () => {
    vi.mocked(browser.getSettings).mockResolvedValue({ showBrowser: false, channel: "chrome" });
    render(<BrowserSettingsPanel />);

    expect(
      await screen.findByText(/did not start on this machine/),
    ).toBeInTheDocument();
  });

  it("shows the card with a spinner while the settings load", () => {
    vi.mocked(browser.getSettings).mockReturnValue(new Promise(() => undefined));
    render(<BrowserSettingsPanel />);

    expect(screen.getByRole("heading", { name: "Browser steps" })).toBeInTheDocument();
    expect(screen.getByText("Reading browser settings…")).toBeInTheDocument();
  });

  it("toasts a failed save with its message and puts the old value back", async () => {
    const user = userEvent.setup();
    vi.mocked(browser.setSettings).mockRejectedValue(new Error("disk full"));
    render(<BrowserSettingsPanel />);

    const toggle = await screen.findByLabelText("Show the browser during runs");
    await user.click(toggle);

    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("disk full")),
    );
    expect(toggle).not.toBeChecked();
  });
});
