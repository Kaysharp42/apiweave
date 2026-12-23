import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Modal } from "../Modal";

function Harness() {
  const [editorOpen, setEditorOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <button type="button" onClick={() => setEditorOpen(true)}>
        Open editor
      </button>
      <Modal isOpen={editorOpen} onClose={() => setEditorOpen(false)} title="Editor" initialFocus={nameRef}>
        <input ref={nameRef} aria-label="Node name" />
        <button type="button" onClick={() => setViewerOpen(true)}>
          Open viewer
        </button>
        <Modal isOpen={viewerOpen} onClose={() => setViewerOpen(false)} title="Viewer">
          <p>viewer content</p>
        </Modal>
      </Modal>
    </>
  );
}

function SingleHarness() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Dialog">
        <button type="button" onClick={() => setOpen(false)}>
          Close dialog
        </button>
      </Modal>
    </>
  );
}

describe("Modal focus return", () => {
  it("returns focus to the opener after a single modal closes", async () => {
    const user = userEvent.setup();
    render(<SingleHarness />);

    const opener = screen.getByRole("button", { name: "Open dialog" });
    await user.click(opener);
    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "Dialog" })).toBeVisible(),
    );

    await user.click(screen.getByRole("button", { name: "Close dialog" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("focuses the panel when a modal has no initialFocus", async () => {
    const user = userEvent.setup();
    render(<SingleHarness />);

    await user.click(screen.getByRole("button", { name: "Open dialog" }));
    const dialog = await screen.findByRole("dialog", { name: "Dialog" });
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    expect(document.activeElement).toHaveAttribute("tabindex", "-1");
  });

  it("leaves focus on a field that took it with autoFocus", async () => {
    function AutoFocusHarness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open dialog
          </button>
          <Modal isOpen={open} onClose={() => setOpen(false)} title="Dialog">
            <input aria-label="Name" autoFocus />
          </Modal>
        </>
      );
    }
    const user = userEvent.setup();
    render(<AutoFocusHarness />);

    await user.click(screen.getByRole("button", { name: "Open dialog" }));
    const field = await screen.findByRole("textbox", { name: "Name" });
    await waitFor(() => expect(field).toHaveFocus());
    // The panel fallback runs a frame after opening; it must not take focus
    // back from a field already inside the dialog.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(field).toHaveFocus();
  });

  it("returns focus to the opener after a nested modal closes with Escape", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Open editor" }));
    await waitFor(() => expect(screen.getByLabelText("Node name")).toHaveFocus());

    const opener = screen.getByRole("button", { name: "Open viewer" });
    await user.click(opener);
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Viewer" })).toBeVisible());

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Viewer" })).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
