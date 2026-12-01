import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import { TitleBar } from "./TitleBar";
import useWindowChromeStore, {
  useOwnWindowChrome,
} from "../../stores/WindowChromeStore";
import { NATIVE_CONTROLS_HEIGHT } from "../../../electron/window_chrome";
import { AppNavBarStyles } from "../../constants/AppNavBar";

type DesktopWindow = {
  __APIWEAVE_IPC__?: unknown;
  __APIWEAVE_DESKTOP__?: unknown;
};

// The suite's setup.ts stubs __APIWEAVE_IPC__ globally, so tests run as the
// desktop shell by default; the web cases opt out and afterEach restores it.
const stubbedIpc = (window as unknown as DesktopWindow).__APIWEAVE_IPC__;

function enterDesktopShell() {
  const w = window as unknown as DesktopWindow;
  w.__APIWEAVE_IPC__ = stubbedIpc ?? {};
  w.__APIWEAVE_DESKTOP__ = {
    applyChrome: () => Promise.resolve(),
  };
}

function leaveDesktopShell() {
  delete (window as unknown as DesktopWindow).__APIWEAVE_IPC__;
}

afterEach(() => {
  const w = window as unknown as DesktopWindow;
  w.__APIWEAVE_IPC__ = stubbedIpc;
  delete w.__APIWEAVE_DESKTOP__;
  useWindowChromeStore.setState({ shellOwnsChrome: false });
  document.documentElement.classList.remove("chrome-merged");
});

describe("TitleBar", () => {
  it("renders nothing outside the desktop shell", () => {
    leaveDesktopShell();

    const { container } = render(<TitleBar />);

    expect(container).toBeEmptyDOMElement();
  });

  it("draws the brand and leaves window controls to the OS", () => {
    enterDesktopShell();

    const { container } = render(<TitleBar />);

    expect(screen.getByText("APIWeave")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Minimize" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
    // Same top-row height as the shell's sidebar head and the native controls
    // overlay, so boot/setup/404 wear matching chrome.
    expect(container.firstElementChild).toHaveClass("aw-top-row");
  });

  it("stands down once the shell owns the chrome", () => {
    enterDesktopShell();
    useWindowChromeStore.setState({ shellOwnsChrome: true });

    const { container } = render(<TitleBar />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe("useOwnWindowChrome", () => {  function Probe() {
    useOwnWindowChrome();
    return null;
  }

  it("claims the chrome and reclaims the title bar's reserved height", () => {
    enterDesktopShell();

    const { unmount } = render(<Probe />);

    expect(useWindowChromeStore.getState().shellOwnsChrome).toBe(true);
    expect(document.documentElement).toHaveClass("chrome-merged");

    // Leaving the shell must hand the chrome back, or routes outside it (setup,
    // 404) would lose their window buttons.
    unmount();

    expect(useWindowChromeStore.getState().shellOwnsChrome).toBe(false);
    expect(document.documentElement).not.toHaveClass("chrome-merged");
  });

  it("is a no-op on the web build, which has no custom chrome", () => {
    leaveDesktopShell();

    render(<Probe />);

    expect(useWindowChromeStore.getState().shellOwnsChrome).toBe(false);
    expect(document.documentElement).not.toHaveClass("chrome-merged");
  });
});

/**
 * The review that closed Phase 3's first layer found the main column's top row
 * sitting under the macOS traffic lights once the sidebar was collapsed. These
 * pin the geometry the fix depends on: the native controls strip and the shared
 * top row stay in step, the 68px rail is wider than the lights, and the
 * traffic-light cluster starts far enough left to stay inside it.
 */
describe("shell top-row geometry", () => {
  it("keeps the native controls strip and the shared top row in step", () => {
    const css = readFileSync(join("src", "index.css"), "utf-8");

    expect(NATIVE_CONTROLS_HEIGHT).toBe(36);
    expect(css).toContain("--aw-top-row: 36px;");
    expect(css).toContain("--aw-top-row: 40px;");
  });

  it("fits the macOS traffic lights inside the 68px rail", () => {
    // Three lights plus their gaps are ~54px wide (the review measured them
    // ending near x=70 from x=16); `x` places the cluster's left edge, so
    // x + 54 must not reach the main column at the rail's width.
    const main = readFileSync(join("electron", "main.ts"), "utf-8");
    const match = main.match(/trafficLightPosition:\s*\{\s*x:\s*(\d+)/);
    expect(match).not.toBeNull();

    const lightCluster = 54;
    const railWidth = AppNavBarStyles.collapsedNavBarWidth!.absolute;
    expect(Number(match![1]) + lightCluster).toBeLessThanOrEqual(railWidth);
    expect(AppNavBarStyles.expandedNavBarWidth!.absolute).toBe(248);
  });

  it("keeps the 800px window floor that the auto-rail serves", () => {
    const main = readFileSync(join("electron", "main.ts"), "utf-8");
    expect(main).toContain("minWidth: 800,");
  });
});
