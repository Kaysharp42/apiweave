import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ButtonSelect from "./ButtonSelect";

const OPTIONS = [
  { value: "", label: "No environment" },
  { value: "env-dev", label: "Development" },
  { value: "env-prod", label: "Production" },
];

describe("ButtonSelect", () => {
  it("opens on click and picks an option", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ButtonSelect options={OPTIONS} value="" onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "No environment" }));
    await user.click(screen.getByRole("option", { name: "Production" }));

    expect(onChange).toHaveBeenCalledWith("env-prod");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("is operable from the keyboard: arrows open and move, Enter picks", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ButtonSelect options={OPTIONS} value="" onChange={onChange} />);

    await user.tab();
    expect(screen.getByRole("button", { name: "No environment" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenCalledWith("env-dev");
  });

  it("runs its action without changing the value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSelect = vi.fn();
    render(
      <ButtonSelect options={OPTIONS} value="env-dev" onChange={onChange} action={{ label: "Settings", icon: null, onSelect }} />,
    );

    await user.click(screen.getByRole("button", { name: "Development" }));
    await user.keyboard("{End}{Enter}");

    expect(onSelect).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Development" })).toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<ButtonSelect options={OPTIONS} value="env-dev" />);

    const trigger = screen.getByRole("button", { name: "Development" });
    await user.click(trigger);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("marks the selected option", async () => {
    const user = userEvent.setup();
    render(<ButtonSelect options={OPTIONS} value="env-prod" />);

    await user.click(screen.getByRole("button", { name: "Production" }));

    expect(screen.getByRole("option", { name: "Production" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: "Development" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("names an icon-only trigger after what it chooses and the current choice", () => {
    render(
      <ButtonSelect
        options={OPTIONS}
        value="env-prod"
        label="Environment"
        icon={<svg />}
        iconOnly
      />,
    );

    expect(
      screen.getByRole("button", { name: "Environment: Production" }),
    ).toBeInTheDocument();
  });

  it("falls back to the placeholder when the value matches no option", () => {
    render(
      <ButtonSelect options={OPTIONS} value="gone" placeholder="Pick one" />,
    );

    expect(screen.getByRole("button", { name: "Pick one" })).toBeInTheDocument();
  });

  it("does not open when disabled, and says so to assistive technology", async () => {
    const user = userEvent.setup();
    render(<ButtonSelect options={OPTIONS} value="" disabled />);

    const trigger = screen.getByRole("button", { name: "No environment" });
    expect(trigger).toBeDisabled();
    await user.click(trigger);

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("reports a choice being applied instead of swapping the label for a spinner", () => {
    const { container } = render(
      <ButtonSelect options={OPTIONS} value="env-dev" label="Project" loading />,
    );

    const trigger = screen.getByRole("button", { name: "Project: Development" });
    expect(trigger).toHaveAttribute("aria-busy", "true");
    expect(trigger).toBeDisabled();
    // The label is still the button's content; only the chevron makes way.
    expect(screen.getByText("Development")).toBeInTheDocument();
    expect(container.querySelector(".animate-spin")).not.toBeNull();
  });

  it("does not dim while loading, so its own spinner stays readable", () => {
    render(
      <ButtonSelect options={OPTIONS} value="env-dev" label="Project" loading />,
    );

    expect(
      screen.getByRole("button", { name: "Project: Development" }),
    ).not.toHaveClass("opacity-50");
  });

  it("dims an explicitly disabled trigger", () => {
    render(<ButtonSelect options={OPTIONS} value="" disabled />);

    expect(
      screen.getByRole("button", { name: "No environment" }),
    ).toHaveClass("opacity-50");
  });

  it("keeps a truncated option's full value in a native tooltip", async () => {
    const user = userEvent.setup();
    const longName = "A project name far too long for a 280px side panel";
    render(
      <ButtonSelect
        options={[{ value: "p1", label: longName }]}
        value=""
        label="Project"
      />,
    );

    await user.click(screen.getByRole("button", { name: /Project:/ }));
    expect(screen.getByRole("option", { name: longName })).toBeInTheDocument();
    // The truncating span carries the full value as the browser tooltip.
    expect(screen.getByTitle(longName)).toHaveTextContent(longName);
  });
});
