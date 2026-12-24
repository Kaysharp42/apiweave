import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useRowReorder } from "./useRowReorder";

function List({
  ids,
  onReorder,
}: {
  ids: string[];
  onReorder?: (ids: string[]) => void;
}) {
  const { listProps, rowReorder } = useRowReorder(ids, onReorder);
  return (
    <ul {...listProps}>
      {ids.map((id) => {
        const reorder = rowReorder(id);
        return (
          <li key={id} data-side={reorder?.dropSide ?? ""} {...reorder?.dragProps}>
            {id}
            {reorder?.moveUp && <button onClick={reorder.moveUp}>{id} up</button>}
            {reorder?.moveDown && (
              <button onClick={reorder.moveDown}>{id} down</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const row = (id: string): HTMLElement =>
  screen.getAllByRole("listitem").find((item) => item.firstChild?.textContent === id)!;

/** Drags one row over another; jsdom lays nothing out, so every row's middle is at 0. */
function dragOver(from: string, to: string, half: "upper" | "lower"): void {
  const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
  fireEvent.dragStart(row(from), { dataTransfer });
  const over = createEvent.dragOver(row(to), { dataTransfer });
  Object.defineProperty(over, "clientY", { value: half === "upper" ? -1 : 1 });
  fireEvent(row(to), over);
}

describe("useRowReorder", () => {
  it("drops a row on the side of the other the pointer is over, even in the gap between rows", () => {
    const onReorder = vi.fn();
    render(<List ids={["a", "b", "c"]} onReorder={onReorder} />);

    dragOver("a", "b", "lower");
    expect(row("b")).toHaveAttribute("data-side", "after");
    fireEvent.drop(screen.getByRole("list"), { dataTransfer: {} });
    expect(onReorder).toHaveBeenLastCalledWith(["b", "a", "c"]);
    expect(row("b")).toHaveAttribute("data-side", "");

    dragOver("c", "a", "upper");
    fireEvent.drop(row("a"), { dataTransfer: {} });
    expect(onReorder).toHaveBeenLastCalledWith(["c", "a", "b"]);

    dragOver("a", "b", "upper");
    fireEvent.drop(row("b"), { dataTransfer: {} });
    expect(onReorder).toHaveBeenCalledTimes(2);
  });

  it("moves a row by one place, except past either end, and not at all without a handler", () => {
    const onReorder = vi.fn();
    const { rerender } = render(<List ids={["a", "b"]} onReorder={onReorder} />);
    expect(screen.queryByText("a up")).toBeNull();
    expect(screen.queryByText("b down")).toBeNull();

    fireEvent.click(screen.getByText("a down"));
    expect(onReorder).toHaveBeenCalledWith(["b", "a"]);

    rerender(<List ids={["a", "b"]} />);
    expect(row("a")).not.toHaveAttribute("draggable");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
