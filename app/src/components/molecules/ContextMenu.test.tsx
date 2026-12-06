import { useState } from "react";
import { Pencil } from "lucide-react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ContextMenu } from "./ContextMenu";

function Harness({
  onSelect = () => undefined,
}: {
  readonly onSelect?: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        data-testid="row"
        onContextMenu={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "F10" && event.shiftKey) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        Row
      </button>
      {open && (
        <ContextMenu
          x={10}
          y={10}
          label="Row actions"
          items={[
            {
              key: "rename",
              icon: Pencil,
              label: "Rename…",
              onSelect,
            },
          ]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** A row that the user can have removed while its menu is still open. */
function RemovableHarness() {
  const [open, setOpen] = useState(false);
  const [hasRow, setHasRow] = useState(true);

  return (
    <>
      {hasRow && (
        <button
          type="button"
          data-testid="row"
          onKeyDown={(event) => {
            if (event.key === "F10" && event.shiftKey) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          Row
        </button>
      )}
      {open && (
        <ContextMenu
          x={10}
          y={10}
          label="Row actions"
          items={[
            {
              key: "delete",
              icon: Pencil,
              label: "Delete…",
              onSelect: () => setHasRow(false),
            },
          ]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

async function openFromKeyboard(user: ReturnType<typeof userEvent.setup>) {
  const row = screen.getByTestId("row");
  row.focus();
  await user.keyboard("{Shift>}{F10}{/Shift}");
  await screen.findByRole("menu", { name: "Row actions" });
  await waitFor(() =>
    expect(screen.getByRole("menuitem", { name: "Rename…" })).toHaveFocus(),
  );
  return row;
}

describe("ContextMenu focus return", () => {
  it("returns focus to the row that opened it when Escape closes the menu", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const row = await openFromKeyboard(user);
    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("menu", { name: "Row actions" })).toBeNull(),
    );
    expect(document.activeElement).toBe(row);
  });

  it("returns focus to the row after an item is activated", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSelect={onSelect} />);

    const row = await openFromKeyboard(user);
    await user.click(screen.getByRole("menuitem", { name: "Rename…" }));

    expect(onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole("menu", { name: "Row actions" })).toBeNull(),
    );
    expect(document.activeElement).toBe(row);
  });

  it("never refuses to close when the row it returns to is gone", async () => {
    const user = userEvent.setup();
    render(<RemovableHarness />);

    screen.getByTestId("row").focus();
    await user.keyboard("{Shift>}{F10}{/Shift}");
    await screen.findByRole("menu", { name: "Row actions" });

    // The action removes the row it was opened from; the focus return is
    // guarded on `isConnected` instead of throwing or reaching for a stale node.
    await user.click(await screen.findByRole("menuitem", { name: "Delete…" }));

    await waitFor(() =>
      expect(screen.queryByRole("menu", { name: "Row actions" })).toBeNull(),
    );
    expect(screen.queryByTestId("row")).toBeNull();
  });

  it("still opens from a pointer right-click", async () => {
    render(<Harness />);

    fireEvent.contextMenu(screen.getByTestId("row"));
    expect(
      await screen.findByRole("menu", { name: "Row actions" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("menu", { name: "Row actions" })).toBeNull(),
    );
  });

  // The pointer path closes through `useCloseOnOutsideOrEscape`'s document
  // listener, not through an item's own key handler. It must put focus back on
  // the row too, or a right-click followed by Escape strands a keyboard user on
  // `<body>`.
  it("returns focus to the row when Escape closes a pointer-opened menu", async () => {
    render(<Harness />);

    const row = screen.getByTestId("row");
    row.focus();
    fireEvent.contextMenu(row);
    await screen.findByRole("menu", { name: "Row actions" });
    // Wait for the menu to take focus, or the row never lost it and the test
    // passes without the focus return it is here to guard.
    const item = screen.getByRole("menuitem", { name: "Rename…" });
    await waitFor(() => expect(document.activeElement).toBe(item));

    // On the document, not the item: the item's own key handler is the other
    // path, covered above.
    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() =>
      expect(screen.queryByRole("menu", { name: "Row actions" })).toBeNull(),
    );
    expect(document.activeElement).toBe(row);
  });
});
