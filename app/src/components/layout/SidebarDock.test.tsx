import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState, type MutableRefObject, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SidebarDock } from "./SidebarDock";
import { useSidebarChrome, AUTO_RAIL_QUERY } from "../../hooks/useSidebarChrome";
import useNavigationStore from "../../stores/NavigationStore";
import { PromptDialog } from "../molecules/PromptDialog";
import { SIDEBAR_LABEL_ID } from "../../constants/SidebarNav";
import type { SidebarChromeState } from "../../types";

function mockViewport(matchesAutoRail: boolean) {
  const listeners = new Set<() => void>();
  let narrow = matchesAutoRail;

  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === AUTO_RAIL_QUERY ? narrow : false;
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => {
      if (query === AUTO_RAIL_QUERY) listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      if (query === AUTO_RAIL_QUERY) listeners.delete(listener);
    },
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia;

  return {
    setNarrow(next: boolean) {
      narrow = next;
      for (const listener of listeners) listener();
    },
  };
}

interface HarnessProps {
  readonly chromeRef: MutableRefObject<SidebarChromeState | null>;
  readonly children: ReactNode;
}

/**
 * The real `useSidebarChrome` with a plain child where the app puts `Sidebar`.
 * The trigger sits outside the dock, so opening the overlay moves focus in
 * rather than finding it already inside.
 */
function Harness({ chromeRef, children }: HarnessProps) {
  const chrome = useSidebarChrome(false);
  chromeRef.current = chrome;

  return (
    <>
      <button type="button" data-testid="trigger" onClick={chrome.onRevealSection}>
        open
      </button>
      <button type="button" data-testid="expand" onClick={chrome.onToggle}>
        expand
      </button>
      <SidebarDock chrome={chrome}>
        {children}
        {/* In the app this id is on the sidebar's `<aside>`; the harness's
            child is a stand-in, so it carries the dialog's name target. */}
        <span id={SIDEBAR_LABEL_ID} className="sr-only">
          Sidebar
        </span>
      </SidebarDock>
    </>
  );
}

let mounts = 0;

function MountCounter() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return <button type="button">First</button>;
}

function NestedPrompt() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="open-prompt" onClick={() => setOpen(true)}>
        Open prompt
      </button>
      <PromptDialog
        open={open}
        onClose={() => setOpen(false)}
        onSubmit={() => undefined}
        title="Nested prompt"
      />
    </>
  );
}

function overlayDialog(): HTMLElement | null {
  return screen.queryByRole("dialog", { name: "Sidebar" });
}

describe("SidebarDock overlay", () => {
  beforeEach(() => {
    mounts = 0;
    act(() =>
      useNavigationStore.setState({
        collapseNavBar: true,
        sidebarOverlayOpen: false,
        selectedNavVal: "workflows",
      }),
    );
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
  });

  it("opens from a rail section without changing the persisted preference", async () => {
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <Harness chromeRef={chromeRef}>
        <MountCounter />
      </Harness>,
    );

    expect(screen.getByText("First").parentElement).toHaveStyle({ width: "68px" });
    expect(overlayDialog()).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByTestId("trigger"));

    const dialog = await waitFor(() => {
      const element = overlayDialog();
      expect(element).not.toBeNull();
      return element!;
    });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(useNavigationStore.getState().collapseNavBar).toBe(true);
    expect(screen.getByText("First").parentElement).toHaveStyle({
      width: "248px",
    });
    // The same Sidebar sits inside the dialog; opening it did not remount it.
    expect(mounts).toBe(1);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("returns focus to the trigger and keeps the preference after Escape", async () => {
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <Harness chromeRef={chromeRef}>
        <MountCounter />
      </Harness>,
    );

    const trigger = screen.getByTestId("trigger") as HTMLButtonElement;
    trigger.focus();
    const user = userEvent.setup();
    await user.click(trigger);
    await waitFor(() => expect(overlayDialog()).not.toBeNull());

    await user.keyboard("{Escape}");

    await waitFor(() => expect(overlayDialog()).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(useNavigationStore.getState().collapseNavBar).toBe(true);
    expect(mounts).toBe(1);
  });

  it("closes on a backdrop click without touching the preference", async () => {
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <Harness chromeRef={chromeRef}>
        <MountCounter />
      </Harness>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByTestId("trigger"));
    await waitFor(() => expect(overlayDialog()).not.toBeNull());

    const backdrop = document.querySelector<HTMLElement>(
      ".fixed.inset-0.z-40",
    );
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);

    await waitFor(() => expect(overlayDialog()).toBeNull());
    expect(useNavigationStore.getState().collapseNavBar).toBe(true);
  });

  it("expands the persisted preference from the explicit control on a wide window", async () => {
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <Harness chromeRef={chromeRef}>
        <MountCounter />
      </Harness>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByTestId("expand"));

    expect(useNavigationStore.getState().collapseNavBar).toBe(false);
    expect(overlayDialog()).toBeNull();
    expect(screen.getByText("First").parentElement).toHaveStyle({
      width: "248px",
    });
  });

  it("opens the overlay from the rail on an auto-railed viewport too", async () => {
    mockViewport(true);
    act(() =>
      useNavigationStore.setState({
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <Harness chromeRef={chromeRef}>
        <MountCounter />
      </Harness>,
    );

    expect(screen.getByText("First").parentElement).toHaveStyle({ width: "68px" });

    const user = userEvent.setup();
    await user.click(screen.getByTestId("trigger"));

    await waitFor(() => expect(overlayDialog()).not.toBeNull());
    expect(useNavigationStore.getState().collapseNavBar).toBe(false);

    act(() => chromeRef.current!.onDismissOverlay());
    await waitFor(() => expect(overlayDialog()).toBeNull());
    expect(screen.getByText("First").parentElement).toHaveStyle({
      width: "68px",
    });
  });

  // A prompt opened from the sidebar is portaled outside the overlay's DOM, so
  // its Escape must not reach the overlay's Escape handler.
  it("does not close the overlay when Escape closes a nested prompt", async () => {
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <Harness chromeRef={chromeRef}>
        <MountCounter />
        <NestedPrompt />
      </Harness>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByTestId("trigger"));
    await waitFor(() => expect(overlayDialog()).not.toBeNull());

    await user.click(screen.getByTestId("open-prompt"));
    await waitFor(() =>
      expect(
        screen.getByRole("dialog", { name: "Nested prompt" }),
      ).toBeInTheDocument(),
    );

    // The prompt's own FocusTrap takes focus; only then is Escape its key.
    const input = screen.getByRole("textbox", { name: "Nested prompt" });
    await waitFor(() => expect(document.activeElement).toBe(input));

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Nested prompt" }),
      ).toBeNull(),
    );
    expect(overlayDialog()).not.toBeNull();
    expect(useNavigationStore.getState().collapseNavBar).toBe(true);
  });

  // Ctrl+B is handled by the shortcut registry, not by a control inside the
  // shell, so nothing handed `useSidebarChrome` a trigger to return to. The
  // element that had focus when the overlay opened is that trigger.
  it("returns focus to the element that had it when the overlay opened from Ctrl+B", async () => {
    mockViewport(true);
    act(() =>
      useNavigationStore.setState({
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <>
        <Harness chromeRef={chromeRef}>
          <MountCounter />
        </Harness>
        <main id="main-content" tabIndex={-1} data-testid="main-column" />
      </>,
    );

    const opener = screen.getByTestId("expand");
    opener.focus();

    act(() => useNavigationStore.getState().toggleSidebarOverlay());
    await waitFor(() => expect(overlayDialog()).not.toBeNull());

    act(() => useNavigationStore.getState().toggleSidebarOverlay());
    await waitFor(() => expect(overlayDialog()).toBeNull());

    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("falls back to the main column instead of <body> when the opener is gone", async () => {
    mockViewport(true);
    act(() =>
      useNavigationStore.setState({
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    render(
      <>
        <Harness chromeRef={chromeRef}>
          <MountCounter />
        </Harness>
        <main id="main-content" tabIndex={-1} data-testid="main-column" />
      </>,
    );

    // Nothing focused: the overlay opens from `<body>`, so there is no trigger
    // to put focus back on when it closes.
    expect(document.activeElement).toBe(document.body);

    act(() => useNavigationStore.getState().toggleSidebarOverlay());
    await waitFor(() => expect(overlayDialog()).not.toBeNull());

    act(() => useNavigationStore.getState().toggleSidebarOverlay());
    await waitFor(() => expect(overlayDialog()).toBeNull());

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("main-column")),
    );
  });

  // The trigger is captured on the opening render only. A later render while
  // open sees focus already inside the overlay; taking that as the trigger
  // would "return" focus to a row that the close just hid.
  it("does not take an element inside the open overlay as the trigger on a later render", async () => {
    mockViewport(true);
    act(() =>
      useNavigationStore.setState({
        collapseNavBar: false,
        sidebarOverlayOpen: false,
      }),
    );
    const chromeRef = { current: null } as MutableRefObject<SidebarChromeState | null>;
    const tree = () => (
      <>
        <Harness chromeRef={chromeRef}>
          <button type="button" data-testid="inside">
            row
          </button>
        </Harness>
        <main id="main-content" tabIndex={-1} data-testid="main-column" />
      </>
    );
    const { rerender } = render(tree());
    expect(document.activeElement).toBe(document.body);

    act(() => useNavigationStore.getState().toggleSidebarOverlay());
    await waitFor(() => expect(overlayDialog()).not.toBeNull());
    screen.getByTestId("inside").focus();

    // Any unrelated render of the shell while the overlay is up.
    rerender(tree());

    act(() => useNavigationStore.getState().toggleSidebarOverlay());
    await waitFor(() => expect(overlayDialog()).toBeNull());

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("main-column")),
    );
  });
});
