import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { git } from "../../utils/apiweaveClient";
import { errorText } from "../../utils/gitRemote";
import { settleWorkspaceTabs } from "../../utils/confirmCloseWorkspaceTabs";
import { restoreSwitcherFocus } from "../../utils/focusWorkspaceSwitcherTrigger";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { Select } from "../atoms/Select";
import { FormField } from "../molecules/FormField";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { BranchOptions } from "./BranchOptions";
import type { SettledEdits } from "../../types";

interface NewBranchDialogProps {
  readonly workspaceId: string;
  /** The name the field starts with. */
  readonly name: string;
}

/**
 * Start a branch and open it, from the open branch or another one. Starting
 * from another leaves the open one, so unsaved canvas edits are settled first;
 * from the open one they simply move along. A refusal shows here.
 */
export function NewBranchDialog({ workspaceId, name }: NewBranchDialogProps) {
  const { availableWorkspaces, currentWorkspace, switchTo } = useWorkspace();
  const openBranch = useWorkspaceSwitcherStore(
    (state) => state.statuses.get(workspaceId)?.branch ?? "",
  );
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const workspace = availableWorkspaces.find(
    (ws) => ws.workspaceId === workspaceId,
  );
  const [branch, setBranch] = useState(name);
  const [chosen, setChosen] = useState<string | null>(null);
  const [branches, setBranches] = useState<readonly string[]>([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const from = chosen ?? openBranch;

  useEffect(() => {
    let live = true;
    git
      .listBranches(workspaceId)
      .then((list) => {
        if (live) setBranches(list.map((entry) => entry.name));
      })
      .catch(() => {
        // The open branch is still offered, and creating reports its own failure.
      });
    return () => {
      live = false;
    };
  }, [workspaceId]);

  const finish = (): void => {
    close();
    restoreSwitcherFocus();
  };

  const create = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = branch.trim();
    if (trimmed === "" || creating) return;
    setCreating(true);
    setError(null);
    let edits: SettledEdits | null = null;
    try {
      if (from !== openBranch) {
        edits = await settleWorkspaceTabs(workspaceId);
        if (edits === null) return;
      }
      await git.createBranch(workspaceId, trimmed, from);
      await edits?.discard();
      if (
        workspace !== undefined &&
        workspaceId !== currentWorkspace?.workspaceId
      )
        switchTo(workspace.slug);
      finish();
    } catch (reason) {
      edits?.keep();
      setError(errorText(reason));
    } finally {
      setCreating(false);
    }
  };

  const dismiss = (): void => {
    if (!creating) finish();
  };

  return (
    <Modal
      isOpen
      onClose={dismiss}
      title={`New branch in ${workspace?.name ?? "this workspace"}`}
      size="sm"
      initialFocus={nameRef}
      footer={
        <>
          <Button variant="ghost" onClick={dismiss} disabled={creating}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={creating}
            disabled={branch.trim() === ""}
          >
            Create branch
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="space-y-4 p-5"
        onSubmit={(event) => void create(event)}
      >
        <FormField label="Branch name">
          <Input
            ref={nameRef}
            value={branch}
            autoComplete="off"
            spellCheck={false}
            disabled={creating}
            onChange={(event) => setBranch(event.target.value)}
          />
        </FormField>
        <FormField label="Start from">
          <Select
            value={from}
            disabled={creating}
            onChange={(event) => setChosen(event.target.value)}
          >
            <BranchOptions
              names={
                branches.includes(openBranch)
                  ? branches
                  : [openBranch, ...branches]
              }
            />
          </Select>
        </FormField>
        <p className="text-xs text-text-secondary">
          {from === openBranch
            ? "Edits you have not committed yet move to the new branch."
            : `Your edits stay on ${openBranch}.`}
        </p>
        {error !== null && <Notice tone="error">{error}</Notice>}
      </form>
    </Modal>
  );
}
