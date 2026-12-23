import { DuplicateItemDialog } from "./DuplicateItemDialog";
import { MoveToWorkspaceDialog } from "./MoveToWorkspaceDialog";
import type { ItemTransferDialogsProps } from "../../types";

/**
 * The duplicate and move dialogs wired the same way on both workspace settings
 * pages: the dialogs themselves are shared components, and what differs is the
 * handler behind each confirm.
 */
export function ItemTransferDialogs<T extends { readonly workspaceId: string }>({
  kind,
  nameOf,
  duplicating,
  moving,
  moveWarnings,
  onDuplicate,
  onMove,
  onCloseDuplicate,
  onCloseMove,
}: ItemTransferDialogsProps<T>) {
  return (
    <>
      <DuplicateItemDialog
        open={duplicating !== null}
        kind={kind}
        sourceName={duplicating ? nameOf(duplicating) : ""}
        sourceWorkspaceId={duplicating?.workspaceId ?? ""}
        onClose={onCloseDuplicate}
        onConfirm={onDuplicate}
      />

      <MoveToWorkspaceDialog
        open={moving !== null}
        itemKind={kind}
        itemName={moving ? nameOf(moving) : ""}
        currentWorkspaceId={moving?.workspaceId ?? ""}
        warnings={moveWarnings}
        onClose={onCloseMove}
        onConfirm={onMove}
      />
    </>
  );
}
