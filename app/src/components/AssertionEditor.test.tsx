import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import AssertionEditor from "./AssertionEditor";
import { ASSERTION_SOURCES } from "../constants/assertionSources";
import type { AssertionValue } from "../types";

const ROW: AssertionValue = {
  source: "prev",
  path: "body.id",
  operator: "equals",
  expectedValue: "7",
};

function mount(value: AssertionValue, onChange = vi.fn()) {
  render(
    <AssertionEditor
      value={value}
      onChange={onChange}
      onCancel={() => undefined}
      onSave={() => undefined}
    />,
  );
  return onChange;
}

describe("AssertionEditor", () => {
  it("offers the same source labels as the add form", () => {
    mount(ROW);
    const select = screen.getByRole("combobox", { name: "Assertion source" });
    expect([...select.querySelectorAll("option")].map((option) => option.textContent)).toEqual(
      ASSERTION_SOURCES.map((source) => source.label),
    );
    expect(select.textContent).toContain("Previous node result (prev.*)");
  });

  it("hides the path field for the status source, and drops any stored path", () => {
    mount({ ...ROW, source: "status", path: "body.id" });
    expect(screen.queryByLabelText("Assertion path or name")).toBeNull();
    expect(screen.getByLabelText("Assertion expected value")).toBeTruthy();
  });

  it("clears the path when the source moves to status", () => {
    const onChange = mount(ROW);
    fireEvent.change(screen.getByRole("combobox", { name: "Assertion source" }), {
      target: { value: "status" },
    });
    expect(onChange).toHaveBeenCalledWith({ ...ROW, source: "status", path: "" });
  });

  it("shows the path field again for a non-status source", () => {
    mount(ROW);
    fireEvent.change(screen.getByRole("combobox", { name: "Assertion source" }), {
      target: { value: "headers" },
    });
    expect(screen.getByLabelText("Assertion path or name")).toBeTruthy();
  });
});
