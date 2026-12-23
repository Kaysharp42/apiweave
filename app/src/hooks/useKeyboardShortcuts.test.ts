import { afterEach, describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import useKeyboardShortcuts from "./useKeyboardShortcuts";

function press(combo: { key: string; ctrlKey?: boolean; shiftKey?: boolean }) {
  const event = new KeyboardEvent("keydown", {
    key: combo.key,
    ctrlKey: !!combo.ctrlKey,
    shiftKey: !!combo.shiftKey,
    bubbles: true,
    cancelable: true,
  });
  const keyCode = combo.key.toUpperCase().charCodeAt(0);
  Object.defineProperty(event, "keyCode", { value: keyCode });
  Object.defineProperty(event, "which", { value: keyCode });
  document.dispatchEvent(event);
}

describe("useKeyboardShortcuts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uses ⌘ instead of Ctrl on macOS, but keeps Control+Tab", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const onNewWorkflow = vi.fn();
    const onNextTab = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onNewWorkflow, onNextTab }));

    press({ key: "n", ctrlKey: true });
    expect(onNewWorkflow).not.toHaveBeenCalled();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true }),
    );
    expect(onNewWorkflow).toHaveBeenCalledTimes(1);

    press({ key: "Tab", ctrlKey: true });
    expect(onNextTab).toHaveBeenCalledTimes(1);
  });

  it("leaves a chord it has no callback for to whoever does", () => {
    // The shell mounts this hook with only onToggleSidebar while a page route
    // covers the canvas; it must not swallow Ctrl+W there.
    renderHook(() => useKeyboardShortcuts({ onToggleSidebar: vi.fn() }));
    const event = new KeyboardEvent("keydown", {
      key: "w",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it("fires onNewWorkflow for ctrl+n", () => {
    const onNewWorkflow = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onNewWorkflow }));

    press({ key: "n", ctrlKey: true });

    expect(onNewWorkflow).toHaveBeenCalledTimes(1);
  });

  it("fires onCloseTab for ctrl+w", () => {
    const onCloseTab = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onCloseTab }));

    press({ key: "w", ctrlKey: true });

    expect(onCloseTab).toHaveBeenCalledTimes(1);
  });

  it("fires onToggleSidebar for ctrl+b, but not while typing", () => {
    const onToggleSidebar = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onToggleSidebar }));

    press({ key: "b", ctrlKey: true });
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "b",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
    input.remove();
  });

  it("fires onNextTab / onPrevTab for ctrl+tab and ctrl+shift+tab", () => {
    const onNextTab = vi.fn();
    const onPrevTab = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onNextTab, onPrevTab }));

    const tabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(tabEvent, "keyCode", { value: 9 });
    Object.defineProperty(tabEvent, "which", { value: 9 });
    document.dispatchEvent(tabEvent);
    expect(onNextTab).toHaveBeenCalledTimes(1);

    const shiftTabEvent = new KeyboardEvent("keydown", {
      key: "Tab",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(shiftTabEvent, "keyCode", { value: 9 });
    Object.defineProperty(shiftTabEvent, "which", { value: 9 });
    document.dispatchEvent(shiftTabEvent);
    expect(onPrevTab).toHaveBeenCalledTimes(1);
  });

  it("does not fire shortcuts while typing in an input", () => {
    const onNewWorkflow = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onNewWorkflow }));

    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    const event = new KeyboardEvent("keydown", {
      key: "n",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "keyCode", {
      value: "n".toUpperCase().charCodeAt(0),
    });
    Object.defineProperty(event, "which", {
      value: "n".toUpperCase().charCodeAt(0),
    });
    input.dispatchEvent(event);

    expect(onNewWorkflow).not.toHaveBeenCalled();
    input.remove();
  });

  it("matches a non-Latin layout by physical key, a Latin one by character", () => {
    const onNewWorkflow = vi.fn();
    const onCloseTab = vi.fn();
    const onShowShortcutsHelp = vi.fn();
    renderHook(() =>
      useKeyboardShortcuts({ onNewWorkflow, onCloseTab, onShowShortcutsHelp }),
    );
    const dispatch = (init: KeyboardEventInit) =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, ...init }),
      );

    // Cyrillic: Ctrl+N types "т".
    dispatch({ key: "т", code: "KeyN", ctrlKey: true });
    expect(onNewWorkflow).toHaveBeenCalledTimes(1);

    // AZERTY: "z" sits on the US "W" key, and "?" on the US "M" key.
    dispatch({ key: "z", code: "KeyW", ctrlKey: true });
    expect(onCloseTab).not.toHaveBeenCalled();
    dispatch({ key: "?", code: "KeyM", shiftKey: true });
    expect(onShowShortcutsHelp).toHaveBeenCalledTimes(1);
  });

  it("focuses search with / whether or not the layout needs Shift to type it", () => {
    const onFocusSearch = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onFocusSearch }));

    press({ key: "/" });
    // AZERTY types "/" with Shift on the ":" key; German with Shift+7.
    press({ key: "/", shiftKey: true });
    expect(onFocusSearch).toHaveBeenCalledTimes(2);
  });

  it("does not fire ctrl+n with another modifier held", () => {
    const onNewWorkflow = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onNewWorkflow }));

    press({ key: "N", ctrlKey: true, shiftKey: true });

    expect(onNewWorkflow).not.toHaveBeenCalled();
  });

  it("opens the shortcuts help for ? outside a field only", () => {
    const onShowShortcutsHelp = vi.fn();
    renderHook(() => useKeyboardShortcuts({ onShowShortcutsHelp }));

    press({ key: "?", shiftKey: true });
    expect(onShowShortcutsHelp).toHaveBeenCalledTimes(1);

    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    textarea.dispatchEvent(
      new KeyboardEvent("keydown", { key: "?", shiftKey: true, bubbles: true }),
    );
    expect(onShowShortcutsHelp).toHaveBeenCalledTimes(1);
    textarea.remove();
  });

  it("stops listening once disabled", () => {
    const onCloseTab = vi.fn();
    const { rerender } = renderHook(
      ({ enabled }) => useKeyboardShortcuts({ enabled, onCloseTab }),
      { initialProps: { enabled: true } },
    );

    rerender({ enabled: false });
    press({ key: "w", ctrlKey: true });

    expect(onCloseTab).not.toHaveBeenCalled();
  });
});
