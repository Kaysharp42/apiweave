import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BrowserLocator } from "@shared/types/BrowserLocator";
import { BrowserLocatorEditor } from "../BrowserLocatorEditor";

function Harness({
  initial,
  onChange,
}: {
  initial: BrowserLocator;
  onChange?: (locator: BrowserLocator) => void;
}) {
  const [locator, setLocator] = useState(initial);
  return (
    <BrowserLocatorEditor
      locator={locator}
      onChange={(next) => {
        setLocator(next);
        onChange?.(next);
      }}
    />
  );
}

describe("BrowserLocatorEditor", () => {
  it("adds a record text, saves a numeric column and clears it", async () => {
    const onChange = vi.fn();
    render(<Harness initial={{ kind: "role", role: "row" }} onChange={onChange} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Add text" }));
    const text = screen.getByPlaceholderText("Text");
    await user.type(text, "A02");
    expect(onChange).toHaveBeenLastCalledWith({ kind: "role", role: "row", has: [{ text: "A02" }] });

    await user.type(screen.getByPlaceholderText("Column (optional)"), "3");
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "role",
      role: "row",
      has: [{ text: "A02", column: 3 }],
    });

    await user.clear(text);
    expect(onChange).toHaveBeenLastCalledWith({ kind: "role", role: "row", has: [{ text: "", column: 3 }] });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "role", role: "row" });
    expect(screen.queryByPlaceholderText("Text")).toBeNull();
  });

  it("sets and clears Under heading, and keeps both fields when the kind changes", async () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={{ kind: "role", role: "row", has: [{ text: "A02", column: "Order" }] }}
        onChange={onChange}
      />,
    );
    const user = userEvent.setup();

    const heading = screen.getByPlaceholderText("Orders");
    await user.type(heading, "Orders");
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "role",
      role: "row",
      has: [{ text: "A02", column: "Order" }],
      under: "Orders",
    });

    await user.selectOptions(screen.getByLabelText("Find the element by"), "css");
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "css",
      value: "",
      has: [{ text: "A02", column: "Order" }],
      under: "Orders",
    });

    await user.clear(heading);
    expect(onChange).toHaveBeenLastCalledWith({
      kind: "css",
      value: "",
      has: [{ text: "A02", column: "Order" }],
    });
  });
});
