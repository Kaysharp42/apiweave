import { useState } from "react";
import type { GitBranchList } from "@shared/types/GitBranchList";
import { Button } from "../atoms/Button";
import { Select } from "../atoms/Select";
import { FormField } from "../molecules/FormField";
import { BranchOptions } from "./BranchOptions";
import { git } from "../../utils/apiweaveClient";
import { errorText } from "../../utils/gitRemote";
import type { RemoteBranchChooserProps } from "../../types";

/**
 * The branch a workspace is cloned from or connects to: nothing until the user
 * asks for the remote's list — the default branch needs no call beyond the
 * clone — then the list, with the default first, and why it could not be read
 * if it could not. Key it by the remote's URL: a list belongs to the remote it
 * was asked of, even when it arrives after another was chosen.
 */
export function RemoteBranchChooser({
  selection,
  branch,
  ownBranch,
  hint,
  disabled,
  onBranchChange,
}: RemoteBranchChooserProps) {
  const [list, setList] = useState<GitBranchList | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setList(await git.listRemoteBranches(selection.url, selection.account));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {list === null ? (
        <Button
          type="button"
          variant="ghost"
          loading={busy}
          disabled={disabled}
          onClick={() => void load()}
        >
          Choose branch…
        </Button>
      ) : (
        <FormField label="Branch" hint={hint}>
          <Select
            aria-label="Branch"
            value={branch}
            onChange={(event) => onBranchChange(event.target.value)}
            disabled={disabled}
          >
            <option value="">
              {ownBranch === undefined
                ? `Default branch${list.defaultBranch === null ? "" : ` (${list.defaultBranch})`}`
                : `This workspace's branch (${ownBranch})`}
            </option>
            <BranchOptions names={list.branches} />
          </Select>
        </FormField>
      )}
      {error !== null && (
        <p role="status" className="text-xs text-status-warning">
          Could not list the repository&apos;s branches: {error}
        </p>
      )}
    </div>
  );
}
