import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectDeleteDialog } from "./ProjectDeleteDialog";

describe("ProjectDeleteDialog", () => {
  it("names the project and states that only an empty project can be deleted", () => {
    render(
      <ProjectDeleteDialog
        open
        projectName="Checkout"
        onClose={() => {}}
        onConfirm={() => {}}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete project")).toBeInTheDocument();
    expect(dialog).toHaveTextContent('"Checkout"');
    expect(dialog).toHaveTextContent(
      "can only be deleted when it has no workflows",
    );
    // The old copy promised this; the service refuses instead.
    expect(dialog).not.toHaveTextContent(/unassigned|lose this project/i);
  });

  it("keeps the same rule when the caller has no project name", () => {
    render(
      <ProjectDeleteDialog open onClose={() => {}} onConfirm={() => {}} />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Delete this project?");
    expect(dialog).toHaveTextContent(
      "can only be deleted when it has no workflows",
    );
  });

  it("does not render when closed", () => {
    render(
      <ProjectDeleteDialog
        open={false}
        onClose={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("confirms through the shared ConfirmDialog", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <ProjectDeleteDialog open onClose={() => {}} onConfirm={onConfirm} />,
    );

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
