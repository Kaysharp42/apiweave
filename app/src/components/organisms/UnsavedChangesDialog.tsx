import { ConfirmDialog } from "../molecules/ConfirmDialog";
import usePendingEditsStore from "../../stores/PendingEditsStore";

/** The Save / Discard / Cancel question asked before unsaved work is closed. */
export function UnsavedChangesDialog() {
  const promptFor = usePendingEditsStore((s) => s.promptFor);
  const purpose = usePendingEditsStore((s) => s.purpose);
  const discardOnly = usePendingEditsStore((s) => s.discardOnly);
  const answer = usePendingEditsStore((s) => s.answer);
  const name = `"${promptFor ?? ""}"`;

  return (
    <ConfirmDialog
      open={promptFor !== null}
      onClose={() => answer("cancel")}
      onConfirm={() => answer(discardOnly ? "discard" : "save")}
      title="Unsaved changes"
      message={
        discardOnly
          ? `${name} has changes that are not applied or saved. Discard them before ${purpose}?`
          : `${name} has changes that are not saved. Save them before ${purpose}?`
      }
      confirmLabel={discardOnly ? "Discard" : "Save"}
      {...(!discardOnly && {
        onSecondary: () => answer("discard"),
        secondaryLabel: "Discard",
      })}
      intent="warning"
    />
  );
}
