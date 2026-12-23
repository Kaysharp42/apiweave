import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { INSTALL_FIREFOX_COMMAND, PLAYWRIGHT_VERSION } from "@shared/browser/playwright_version";
import type { FirefoxInstallStatus } from "@shared/types/FirefoxInstallStatus";
import { BrowserSettingsPanel } from "../BrowserSettingsPanel";
import { browser } from "../../../utils/apiweaveClient";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../../utils/apiweaveClient", () => ({
  browser: {
    getSettings: vi.fn(),
    setSettings: vi.fn(),
    listInstalled: vi.fn(),
    installFirefox: vi.fn(),
    cancelFirefoxInstall: vi.fn(),
    firefoxInstallStatus: vi.fn(),
    onFirefoxInstallStatus: vi.fn(),
  },
}));

describe("BrowserSettingsPanel", () => {
  beforeEach(() => {
    vi.mocked(browser.getSettings).mockResolvedValue({ showBrowser: false });
    vi.mocked(browser.setSettings).mockImplementation(async (settings) => settings);
    vi.mocked(browser.listInstalled).mockReset();
    vi.mocked(browser.listInstalled).mockResolvedValue(["msedge"]);
    vi.mocked(browser.installFirefox).mockResolvedValue({
      state: "installing",
      percent: 0,
    });
    vi.mocked(browser.cancelFirefoxInstall).mockResolvedValue();
    vi.mocked(browser.firefoxInstallStatus).mockResolvedValue({ state: "idle" });
    vi.mocked(browser.onFirefoxInstallStatus).mockReturnValue(() => {});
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
    expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Downloads about 120 MB from Playwright's servers and uses about 310 MB of disk. The download tells them your operating system and Playwright version.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Choose Install, or run the command below and then choose Check again/),
    ).toBeInTheDocument();
  });

  it("shows install progress and checks browsers again when Firefox is installed", async () => {
    const user = userEvent.setup();
    let listener: ((status: FirefoxInstallStatus) => void) | undefined;
    vi.mocked(browser.getSettings).mockResolvedValue({
      showBrowser: false,
      channel: "firefox",
    });
    vi.mocked(browser.listInstalled).mockResolvedValueOnce(["msedge"]);
    vi.mocked(browser.listInstalled).mockResolvedValue(["msedge", "firefox"]);
    vi.mocked(browser.onFirefoxInstallStatus).mockImplementation((callback) => {
      listener = callback;
      return () => {};
    });
    render(<BrowserSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: "Install" }));
    expect(browser.installFirefox).toHaveBeenCalled();
    act(() => listener?.({ state: "installing", percent: 42 }));
    expect(await screen.findByText("Downloading Firefox… 42%")).toBeInTheDocument();
    act(() => listener?.({ state: "installing", percent: 100 }));
    expect(await screen.findByText("Unpacking and checking Firefox…")).toBeInTheDocument();

    act(() => listener?.({ state: "idle" }));
    await vi.waitFor(() =>
      expect(browser.listInstalled).toHaveBeenLastCalledWith(true),
    );
    await user.click(await screen.findByRole("button", { name: /^Browser:/ }));
    expect(
      screen.getByRole("option", { name: "Playwright Firefox" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Playwright Firefox did not start on this machine/),
    ).not.toBeInTheDocument();
  });

  it("keeps progress and Cancel visible when another browser is chosen and during Check again", async () => {
    const user = userEvent.setup();
    let listener: ((status: FirefoxInstallStatus) => void) | undefined;
    vi.mocked(browser.getSettings).mockResolvedValue({
      showBrowser: false,
      channel: "firefox",
    });
    vi.mocked(browser.listInstalled).mockResolvedValue(["msedge"]);
    vi.mocked(browser.onFirefoxInstallStatus).mockImplementation((callback) => {
      listener = callback;
      return () => {};
    });
    render(<BrowserSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: "Install" }));
    act(() => listener?.({ state: "installing", percent: 42 }));
    expect(await screen.findByText("Downloading Firefox… 42%")).toBeInTheDocument();
    expect(
      screen.queryByText(/Playwright Firefox did not start on this machine/),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Browser:/ }));
    await user.click(screen.getByRole("option", { name: "Automatic (Microsoft Edge)" }));
    expect(screen.getByText("Downloading Firefox… 42%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    vi.mocked(browser.listInstalled).mockReturnValue(new Promise(() => undefined));
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(screen.getByText("Downloading Firefox… 42%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("checks browsers again when a cancelled install becomes idle and finds Firefox", async () => {
    const user = userEvent.setup();
    let listener: ((status: FirefoxInstallStatus) => void) | undefined;
    vi.mocked(browser.getSettings).mockResolvedValue({
      showBrowser: false,
      channel: "firefox",
    });
    vi.mocked(browser.listInstalled).mockResolvedValueOnce(["msedge"]);
    vi.mocked(browser.listInstalled).mockResolvedValue(["msedge", "firefox"]);
    vi.mocked(browser.onFirefoxInstallStatus).mockImplementation((callback) => {
      listener = callback;
      return () => {};
    });
    render(<BrowserSettingsPanel />);

    await user.click(await screen.findByRole("button", { name: "Install" }));
    act(() => listener?.({ state: "installing", percent: 10 }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(browser.cancelFirefoxInstall).toHaveBeenCalled();
    act(() => listener?.({ state: "idle" }));
    await vi.waitFor(() =>
      expect(browser.listInstalled).toHaveBeenLastCalledWith(true),
    );
    await user.click(await screen.findByRole("button", { name: /^Browser:/ }));
    expect(
      screen.getByRole("option", { name: "Playwright Firefox" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Playwright Firefox did not start on this machine/),
    ).not.toBeInTheDocument();
  });

  it("shows a missing-libraries failure with its own command only, and can still install", async () => {
    const message = `Playwright Firefox could not be started: this machine is missing system libraries it needs. Install them with "npx playwright@${PLAYWRIGHT_VERSION} install-deps firefox".`;
    vi.mocked(browser.getSettings).mockResolvedValue({
      showBrowser: false,
      channel: "firefox",
    });
    vi.mocked(browser.firefoxInstallStatus).mockResolvedValue({
      state: "failed",
      message,
      missingLibraries: true,
    });
    render(<BrowserSettingsPanel />);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(
      screen.queryByText(/Choose Install, or run the command below/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(INSTALL_FIREFOX_COMMAND)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Check again" }),
    ).toBeInTheDocument();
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
