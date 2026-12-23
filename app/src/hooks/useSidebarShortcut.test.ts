import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import useNavigationStore from "../stores/NavigationStore";
import { useSidebarShortcut } from "./useSidebarShortcut";

function pressCtrlB(): void {
  document.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "b",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function stubAutoRail(matches: boolean): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches }) as MediaQueryList),
  );
}

describe("useSidebarShortcut", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens the overlay while the viewport forces the rail", () => {
    stubAutoRail(true);
    const overlay = vi.spyOn(
      useNavigationStore.getState(),
      "toggleSidebarOverlay",
    );
    renderHook(() => useSidebarShortcut());

    pressCtrlB();

    expect(overlay).toHaveBeenCalledTimes(1);
  });

  it("writes the collapse preference on a wide window", () => {
    stubAutoRail(false);
    const collapse = vi.spyOn(
      useNavigationStore.getState(),
      "toggleNavBarCollapse",
    );
    renderHook(() => useSidebarShortcut());

    pressCtrlB();

    expect(collapse).toHaveBeenCalledTimes(1);
  });

  it("ignores Ctrl+B while typing", () => {
    stubAutoRail(true);
    const overlay = vi.spyOn(
      useNavigationStore.getState(),
      "toggleSidebarOverlay",
    );
    renderHook(() => useSidebarShortcut());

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
    input.remove();

    expect(overlay).not.toHaveBeenCalled();
  });
});
