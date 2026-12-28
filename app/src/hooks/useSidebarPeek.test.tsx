import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSidebarPeek } from "./useSidebarPeek";

function Rail() {
  const { open, dockRef, onHoverStart } = useSidebarPeek(true);
  return (
    <aside ref={dockRef} data-open-rail={open} onPointerEnter={onHoverStart}>
      <ul>
        <li draggable>row</li>
      </ul>
    </aside>
  );
}

const wait = (): void => act(() => void vi.advanceTimersByTime(1000));

describe("useSidebarPeek", () => {
  afterEach(() => void vi.useRealTimers());

  it("stays open while a row is dragged, and closes when the drag ends away from it", () => {
    vi.useFakeTimers();
    render(<Rail />);
    const dock = screen.getByRole("complementary");
    dock.getBoundingClientRect = () => new DOMRect(0, 0, 248, 800);
    fireEvent.pointerEnter(dock);
    wait();
    const row = screen.getByRole("listitem");

    fireEvent.dragStart(row);
    // What a browser sends as a native drag starts: the page is "left" with no button down.
    fireEvent(document.documentElement, new MouseEvent("pointerleave"));
    wait();
    expect(dock.dataset["openRail"]).toBe("true");

    // A drop can take the row out of the page before its drag ends, and a drop
    // outside the window is followed by no pointer move.
    row.remove();
    fireEvent(row, new MouseEvent("dragend", { clientX: 600, clientY: 400 }));
    wait();
    expect(dock.dataset["openRail"]).toBe("false");
  });
});
