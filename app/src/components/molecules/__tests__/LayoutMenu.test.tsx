import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LayoutMenu } from "../LayoutMenu";

function renderMenu() {
  const onApply = vi.fn();
  render(
    <LayoutMenu
      current="rows"
      defaultLayout="rows"
      onApply={onApply}
      onChangeDefault={vi.fn()}
    />,
  );
  return { onApply, wand: screen.getByRole("button", { name: "Auto-layout: Rows" }) };
}

describe("LayoutMenu", () => {
  it("applies the default on click, and stays open while layouts are compared", async () => {
    const user = userEvent.setup();
    const { onApply, wand } = renderMenu();

    await user.click(wand);
    expect(onApply).toHaveBeenLastCalledWith("rows");

    // Hover opens it.
    await user.unhover(wand);
    await user.hover(wand);
    await user.click(await screen.findByRole("menuitemradio", { name: /^Line/ }));

    expect(onApply).toHaveBeenLastCalledWith("line");
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("opens from the keyboard, moves, and gives focus back on Escape", async () => {
    const user = userEvent.setup();
    const { onApply, wand } = renderMenu();

    wand.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("menuitemradio", { name: /^Rows/ })).toHaveFocus();
    expect(onApply).not.toHaveBeenCalled();

    await user.keyboard("{ArrowDown}{Enter}");
    expect(onApply).toHaveBeenLastCalledWith("line");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(wand).toHaveFocus();
  });
});
