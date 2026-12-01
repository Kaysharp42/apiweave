import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { AsciiField, THEME_ATTRIBUTES } from "./AsciiField";
import { SWEEP_TOTAL_MS } from "../../utils/asciiField";

/** jsdom has no 2D context; this records what the field draws. */
function fakeContext() {
  return {
    font: "",
    textBaseline: "alphabetic",
    fillStyle: "",
    globalAlpha: 1,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 6.6 })),
  };
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

let context: ReturnType<typeof fakeContext>;
let requestFrame: ReturnType<typeof vi.fn>;
let cancelFrame: ReturnType<typeof vi.fn>;

function withContext() {
  context = fakeContext();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => context as unknown as CanvasRenderingContext2D,
  );
}

beforeEach(() => {
  requestFrame = vi.fn(() => 42);
  cancelFrame = vi.fn();
  vi.stubGlobal("requestAnimationFrame", requestFrame);
  vi.stubGlobal("cancelAnimationFrame", cancelFrame);
  stubReducedMotion(false);
  // jsdom has no 2D context (and logs when asked for one).
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("style");
  document.documentElement.classList.remove("dark");
});

describe("AsciiField", () => {
  test("is a decorative layer: hidden from assistive tech, never hit-tested", () => {
    render(<AsciiField className="z-0" />);
    const layer = screen.getByTestId("ascii-field");
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(layer).toHaveClass(
      "pointer-events-none",
      "absolute",
      "inset-0",
      "z-0",
    );
    expect(layer.querySelector("canvas")).not.toBeNull();
  });

  test("does nothing without a 2D context", () => {
    const { unmount } = render(<AsciiField />);
    expect(requestFrame).not.toHaveBeenCalled();
    unmount();
  });

  test("sweeps in once on mount", () => {
    withContext();
    render(<AsciiField seed={7} />);
    expect(requestFrame).toHaveBeenCalledTimes(1);
  });

  test("measures with the mono family from the --font-mono token", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      getPropertyValue: (name: string) =>
        name === "--font-mono" ? '"IBM Plex Mono", monospace' : "",
      color: "rgb(0, 0, 0)",
    } as unknown as CSSStyleDeclaration);
    withContext();
    render(<AsciiField seed={7} />);
    expect(context.font).toContain('"IBM Plex Mono", monospace');
  });

  test("falls back to the bundled mono family when the token is empty", () => {
    withContext();
    render(<AsciiField seed={7} />);
    expect(context.font).toContain('"JetBrains Mono", ui-monospace, monospace');
  });

  test("lands every row in place and stops once the sweep is over", () => {
    withContext();
    render(<AsciiField seed={7} />);
    const tick = requestFrame.mock.calls[0]?.[0] as FrameRequestCallback;
    tick(1000);
    expect(requestFrame).toHaveBeenCalledTimes(2);
    context.fillText.mockClear();
    tick(1000 + SWEEP_TOTAL_MS);
    expect(requestFrame).toHaveBeenCalledTimes(2);
    expect(context.fillText).toHaveBeenCalled();
    for (const call of context.fillText.mock.calls) expect(call[1]).toBe(0);
  });

  test("paints a still field under reduced motion, with no frame loop", () => {
    stubReducedMotion(true);
    withContext();
    render(<AsciiField seed={7} />);
    expect(requestFrame).not.toHaveBeenCalled();
    expect(context.fillText).toHaveBeenCalled();
    // Every row lands in place: no sweep offset.
    for (const call of context.fillText.mock.calls) expect(call[1]).toBe(0);
  });

  test("paints a still field when the document is hidden", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    withContext();
    render(<AsciiField seed={7} />);
    expect(requestFrame).not.toHaveBeenCalled();
    expect(context.fillText).toHaveBeenCalled();
  });

  test("settles a running sweep when the tab is hidden", () => {
    withContext();
    render(<AsciiField seed={7} />);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    context.fillText.mockClear();
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(cancelFrame).toHaveBeenCalledWith(42);
    expect(context.fillText).toHaveBeenCalled();
    for (const call of context.fillText.mock.calls) expect(call[1]).toBe(0);
    hidden.mockRestore();
  });

  test("watches the attributes a theme switch writes on <html>", () => {
    // Two dark-family themes share `.dark` and change only `data-theme` or
    // `data-interface-theme`; without the interface attribute the field would
    // keep the previous theme's accent after switching between them.
    expect(THEME_ATTRIBUTES).toEqual([
      "class",
      "data-theme",
      "data-interface-theme",
      "style",
    ]);
  });

  test("replays the sweep when the theme changes the accent", async () => {
    withContext();
    render(<AsciiField seed={7} />);
    expect(requestFrame).toHaveBeenCalledTimes(1);
    await act(async () => {
      document.documentElement.style.setProperty(
        "--aw-primary",
        "rgb(93 222 137)",
      );
      document.documentElement.classList.add("dark");
      // MutationObserver callbacks run as a microtask.
      await Promise.resolve();
    });
    expect(requestFrame).toHaveBeenCalledTimes(2);
  });

  test("stops the frame loop and disconnects its observers on unmount", () => {
    withContext();
    const resizeDisconnect = vi.spyOn(ResizeObserver.prototype, "disconnect");
    const mutationDisconnect = vi.spyOn(
      MutationObserver.prototype,
      "disconnect",
    );
    const removeListener = vi.spyOn(document, "removeEventListener");
    const { unmount } = render(<AsciiField seed={7} />);

    unmount();
    expect(cancelFrame).toHaveBeenCalledWith(42);
    expect(resizeDisconnect).toHaveBeenCalled();
    expect(mutationDisconnect).toHaveBeenCalled();
    expect(removeListener).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
    );
  });
});
