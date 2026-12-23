import { useEffect, useState } from "react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Button } from "../atoms/Button";
import { Select } from "../atoms/Select";
import { FormField } from "../molecules/FormField";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { Spinner } from "../atoms/Spinner";
import { BranchOptions } from "./BranchOptions";
import { git } from "../../utils/apiweaveClient";
import { errorText } from "../../utils/gitRemote";
import { confirmCloseTabs } from "../../stores/PendingEditsStore";
import useTabStore from "../../stores/TabStore";
import type { GitBranchDialogProps } from "../../types";

/**
 * Open another branch of the workspace. The list is read when the dialog
 * opens; the current branch is named but not offered. Unsaved canvas edits are
 * settled first, as closing their tabs would, because they belong to the branch
 * being left. A refused switch (a merge waiting, a run in progress) says why
 * here without closing.
 */
export function GitBranchDialog({
  workspaceId,
  currentBranch,
  onClose,
  onSwitched,
}: GitBranchDialogProps) {
  const [branches, setBranches] = useState<readonly string[]>([]);
  const [branch, setBranch] = useState("");
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    git
      .listBranches(workspaceId)
      .then((list) => {
        if (!live) return;
        const options = list.branches.filter((name) => name !== currentBranch);
        setBranches(options);
        setBranch(options[0] ?? "");
      })
      .catch((reason: unknown) => {
        if (live) setError(errorText(reason));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [workspaceId, currentBranch]);

  const switchTo = async (): Promise<void> => {
    if (branch === "" || switching) return;
    setSwitching(true);
    setError(null);
    try {
      const open = useTabStore
        .getState()
        .tabs.filter((tab) => tab.workspaceId === workspaceId);
      if (!(await confirmCloseTabs(open.map((tab) => tab.id)))) return;
      const status: WorkspaceGitStatus = await git.switchBranch(
        workspaceId,
        branch,
      );
      onSwitched(status);
      onClose();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSwitching(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={switching ? () => undefined : onClose}
      title="Switch branch"
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={switching}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={switching}
            disabled={loading || branch === ""}
            onClick={() => void switchTo()}
          >
            Switch branch
          </Button>
        </>
      }
    >
      <div className="space-y-4 p-5">
        <p className="text-body text-text-secondary">
          This workspace currently tracks{" "}
          <strong className="font-semibold text-text-primary">
            {currentBranch}
          </strong>
          . Switching shows another branch&apos;s workflows, projects and
          environments instead. Your edits stay on this branch and come back when
          you switch back to it.
        </p>
        {loading ? (
          <p className="flex items-center gap-2 text-body text-text-secondary">
            <Spinner size="sm" />
            Reading the branches…
          </p>
        ) : branches.length === 0 && error === null ? (
          <p className="text-body text-text-secondary">
            There is no other branch to switch to.
          </p>
        ) : (
          <FormField label="Branch">
            <Select
              aria-label="Branch"
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              disabled={switching || branches.length === 0}
            >
              <BranchOptions names={branches} />
            </Select>
          </FormField>
        )}
        {error !== null && <Notice tone="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
