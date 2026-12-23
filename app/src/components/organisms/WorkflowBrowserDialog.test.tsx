import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkflowBrowserDialog } from "../organisms/WorkflowBrowserDialog";

describe("WorkflowBrowserDialog", () => {
  it("stores canonical values, clears an empty field, and refuses a value this app does not know", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <WorkflowBrowserDialog
        open
        settings={{ locale: "fr-ca", timezoneId: "europe/paris" }}
        onClose={onClose}
        onApply={onApply}
      />,
    );

    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "not a locale" } });
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "Mars/Base" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Not a language this app knows. Use a tag such as fr-FR.")).toBeInTheDocument();
    expect(screen.getByText("Not a time zone this app knows. Use a name such as Europe/Paris.")).toBeInTheDocument();
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "fr-ca" } });
    fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "europe/paris" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith({ locale: "fr-CA", timezoneId: "Europe/Paris" });
    expect(onClose).toHaveBeenCalledTimes(1);

    onApply.mockClear();
    onClose.mockClear();
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith({ timezoneId: "Europe/Paris" });
  });
});
