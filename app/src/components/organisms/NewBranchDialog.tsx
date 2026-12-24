import { useId, useRef, useState, type FormEvent } from "react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import { restoreSwitcherFocus } from "../../utils/focusWorkspaceSwitcherTrigger";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { Select } from "../atoms/Select";
import { FormField } from "../molecules/FormField";
import { Modal } from "../molecules/Modal";
import { Notice } from "../molecules/Notice";
import { BranchOptions } from "./BranchOptions";
import { useCreateBranch } from "../../hooks/useCreateBranch";
import { useNewBranchName } from "../../hooks/useNewBranchName";
import { CodeFolderHint } from "../molecules/CodeFolderHint";

interface NewBranchDialogProps {
  readonly workspaceId: string;
  /** The name the field starts with; empty for the code's branch, when the workspace lacks it. */
  readonly name: string;
  /** The branch it starts from, when not the open one. */
  readonly from?: string | undefined;
}

/**
 * Start a branch and open it, from the open branch or another one. Starting
 * from another leaves the open one, so unsaved canvas edits are settled first;
 * from the open one they simply move along. A refusal shows here.
 */
export function NewBranchDialog({
  workspaceId,
  name,
  from: startFrom,
}: NewBranchDialogProps) {
  const { availableWorkspaces, currentWorkspace, switchTo } = useWorkspace();
  const openBranch = useWorkspaceSwitcherStore(
    (state) => state.statuses.get(workspaceId)?.branch ?? "",
  );
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const workspace = availableWorkspaces.find(
    (ws) => ws.workspaceId === workspaceId,
  );
  const [chosen, setChosen] = useState<string | null>(startFrom ?? null);
  const { branch, setBranch, branches, folder, matchesCode } =
    useNewBranchName(workspaceId, name);
  const nameRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const from = chosen ?? openBranch;
  // The list can still be loading, or have failed: the value needs an option.
  const unlisted = [...new Set([openBranch, from])].filter(
    (listed) => !branches.includes(listed),
  );

  const finish = (): void => {
    close();
    restoreSwitcherFocus();
  };

  const { creating, error, create } = useCreateBranch(
    workspaceId,
    openBranch,
    () => {
      if (
        workspace !== undefined &&
        workspaceId !== currentWorkspace?.workspaceId
      )
        switchTo(workspace.slug);
      finish();
    },
  );

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const trimmed = branch.trim();
    if (trimmed === "" || creating) return;
    void create(trimmed, from);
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
        onSubmit={submit}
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
        <CodeFolderHint
          workspaceId={workspaceId}
          folder={folder}
          matches={matchesCode}
        />
        <FormField label="Start from">
          <Select
            value={from}
            disabled={creating}
            onChange={(event) => setChosen(event.target.value)}
          >
            <BranchOptions names={[...unlisted, ...branches]} />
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
