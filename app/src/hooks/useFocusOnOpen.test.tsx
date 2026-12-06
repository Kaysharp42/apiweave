import { act, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFocusOnOpen } from "./useFocusOnOpen";

function Harness({ open }: { open: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useFocusOnOpen(open, ref);
  return (
    <>
      <button type="button">elsewhere</button>
      <input ref={ref} aria-label="target" />
    </>
  );
}

function FallbackHarness({ open }: { open: boolean }) {
  const fallback = useRef<HTMLDivElement>(null);
  useFocusOnOpen(open, undefined, fallback);
  return (
    <>
      <button type="button">elsewhere</button>
      <div ref={fallback} tabIndex={-1} data-testid="panel" />
    </>
  );
}

describe("useFocusOnOpen", () => {
  beforeEach(() =>
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    }),
  );
  afterEach(() => vi.useRealTimers());

  it("focuses the target a frame after each opening", () => {
    const view = render(<Harness open={false} />);
    const target = view.getByLabelText("target");
    const elsewhere = view.getByRole("button", { name: "elsewhere" });

    act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).not.toBe(target);

    view.rerender(<Harness open />);
    expect(document.activeElement).not.toBe(target);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).toBe(target);

    elsewhere.focus();
    view.rerender(<Harness open={false} />);
    view.rerender(<Harness open />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).toBe(target);
  });

  it("leaves focus alone on a re-render that keeps it open", () => {
    const view = render(<Harness open />);
    act(() => vi.advanceTimersToNextFrame());
    const elsewhere = view.getByRole("button", { name: "elsewhere" });
    elsewhere.focus();

    view.rerender(<Harness open />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).toBe(elsewhere);
  });

  it("focuses the fallback when a dialog has no explicit target", () => {
    const view = render(<FallbackHarness open={false} />);
    const panel = view.getByTestId("panel");

    view.rerender(<FallbackHarness open />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).toBe(panel);
  });

  it("cancels the pending focus when it closes within the frame", () => {
    const view = render(<Harness open />);
    view.rerender(<Harness open={false} />);
    act(() => vi.advanceTimersToNextFrame());
    expect(document.activeElement).not.toBe(view.getByLabelText("target"));
  });
});
