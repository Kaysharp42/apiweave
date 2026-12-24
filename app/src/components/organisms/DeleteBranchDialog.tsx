import { useState } from "react";
import { toast } from "sonner";
import { Button } from "../atoms/Button";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import useBranchActionStore, {
  forgetOutcome,
} from "../../stores/BranchActionStore";
import { git } from "../../utils/apiweaveClient";
import { errorText } from "../../utils/gitRemote";
import { settleWorkspaceTabs } from "../../utils/confirmCloseWorkspaceTabs";
import { restoreSwitcherFocus } from "../../utils/focusWorkspaceSwitcherTrigger";
import type { BranchDeletion } from "../../types";

/**
 * Asks before a branch is deleted, and again, naming what would be lost, when
 * it holds work the main branch does not.
 */
export function DeleteBranchDialog({ deletion }: { readonly deletion: BranchDeletion }) {
  const { workspaceId, branch, baseBranch } = deletion;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(deletion.isOpen);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [movedOn, setMovedOn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = (): void => {
    if (busy) return;
    useBranchActionStore.setState({ deleting: null });
    restoreSwitcherFocus();
  };

  const remove = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      if (open) {
        const edits = await settleWorkspaceTabs(workspaceId);
        if (edits === null) return;
        try {
          await git.switchBranch(workspaceId, baseBranch);
        } catch (reason) {
          edits.keep();
          throw reason;
        }
        await edits.discard();
        setOpen(false);
      }
      const result = await git.deleteBranch(
        workspaceId,
        branch,
        confirm === null ? undefined : { confirm },
      );
      if (result.ok) {
        toast.success(`${branch} was deleted`);
        useBranchActionStore.setState({ deleting: null });
        forgetOutcome(workspaceId);
        restoreSwitcherFocus();
      } else if (result.code === "unmerged" && result.confirm !== undefined) {
        setMovedOn(confirm !== null);
        setConfirm(result.confirm);
      } else {
        setError(result.message);
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={close}
      title={`Delete ${branch}?`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button size="sm" intent="error" loading={busy} onClick={() => void remove()}>
            {confirm === null ? "Delete branch" : "Delete anyway"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 p-5 text-body break-words text-text-secondary">
        {confirm === null ? (
          <p>
            The branch is removed from this computer and from the remote.
            {open && ` ${baseBranch} opens first.`}
          </p>
        ) : (
          <Notice tone="warning" live>
            {movedOn && "The branch changed since you were asked. "}
            {branch} holds work that is not on {baseBranch}. Deleting it loses
            that work and the runs made on this branch.
          </Notice>
        )}
        {error !== null && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
