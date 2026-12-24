import { useId, type Ref } from "react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Notice } from "../molecules/Notice";
import { remoteHost } from "../../utils/gitErrorMessages";
import { branchEntryKey } from "../../utils/branchEntries";
import { WorkspaceSwitcherBranchField } from "./WorkspaceSwitcherBranchField";
import { WorkspaceSwitcherBranchRow } from "./WorkspaceSwitcherBranchRow";
import { WorkspaceSwitcherOpenActions } from "./WorkspaceSwitcherOpenActions";
import { useBranchListKeyboard } from "../../hooks/useBranchListKeyboard";
import { arrangeBranches } from "../../utils/arrangeBranches";
import {
  branchListIds,
  WorkspaceSwitcherBranchLists,
} from "./WorkspaceSwitcherBranchLists";
import type { useHighlightedBranch } from "../../hooks/useHighlightedBranch";
import type { useSwitcherBranchCommands } from "../../hooks/useSwitcherBranchCommands";
import type { BranchEntry } from "../../types";

interface WorkspaceSwitcherBranchesProps {
  readonly workspaceName: string;
  readonly status: WorkspaceGitStatus;
  readonly entries: readonly BranchEntry[];
  /** The branch matching the one in the linked code folder. */
  readonly codeBranch: string | null;
  /** The list has not been read yet. */
  readonly loading: boolean;
  readonly query: string;
  /** The highlighted row, and how to move it. */
  readonly highlight: ReturnType<typeof useHighlightedBranch>;
  /** The branch being opened; nothing else can be picked meanwhile. */
  readonly busy: string | null;
  readonly error: string | null;
  readonly inputRef: Ref<HTMLInputElement>;
  readonly onQuery: (query: string) => void;
  /** A merge, update or pull request is under way. */
  readonly acting: boolean;
  /** What a row and the open branch's buttons ask for. */
  readonly commands: ReturnType<typeof useSwitcherBranchCommands>;
  /** Left arrow at the start of the field: back to the workspaces. */
  readonly onLeave: () => void;
}

function BranchError({ error }: { readonly error: string | null }) {
  if (error === null) return null;
  return (
    <div className="px-2 pb-1.5">
      <Notice tone="error">{error}</Notice>
    </div>
  );
}

/**
 * The switcher's right column: a field that filters or names a branch, and the
 * branches. Focus stays in the field; the arrows move the highlighted row and
 * Enter opens it.
 */
export function WorkspaceSwitcherBranches({
  workspaceName,
  status,
  entries,
  codeBranch,
  loading,
  query,
  highlight,
  busy,
  error,
  inputRef,
  onQuery,
  acting,
  commands,
  onLeave,
}: WorkspaceSwitcherBranchesProps) {
  const { onPick, onReview, onDelete } = commands;
  const id = useId();
  const optionId = (index: number): string => `${id}-${index}`;
  const { active, move, handleKeyDown } = useBranchListKeyboard({
    id,
    asked: `${status.workspaceId}\n${query}`,
    entries,
    highlight: highlight.activeIndex,
    loading,
    busy,
    onHighlight: highlight.setHighlight,
    onPick,
    onLeave,
  });

  const remoteHeading = `On ${remoteHost(status.remoteUrl) ?? "the remote"}`;

  // Entries keep the order `branchEntries` gave them, so an index is also the arrow keys' position.
  const row = (entry: BranchEntry, index: number) => (
    <WorkspaceSwitcherBranchRow
      key={branchEntryKey(entry)}
      id={optionId(index)}
      entry={entry}
      status={status}
      query={query}
      codeBranch={codeBranch}
      remoteHeading={remoteHeading}
      highlighted={index === active}
      busy={busy}
      acting={acting}
      onHover={() => move(index)}
      onPick={onPick}
      onDelete={onDelete}
    />
  );

  const rows = entries.map(row);
  const { cardAt, cardMerged, firstRemote, remoteEnd } = arrangeBranches(
    entries,
    status,
    query,
    codeBranch,
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <h3 className="truncate px-3 pb-1.5 pt-2 text-2xs font-semibold text-text-secondary">
        Branches of {workspaceName}
      </h3>
      <WorkspaceSwitcherBranchField
        inputRef={inputRef}
        controls={branchListIds(id, cardAt)}
        activeId={active < 0 ? undefined : optionId(active)}
        query={query}
        onQuery={onQuery}
        onKeyDown={handleKeyDown}
      />
      <BranchError error={error} />

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <WorkspaceSwitcherBranchLists
          id={id}
          workspaceName={workspaceName}
          remoteHeading={remoteHeading}
          rows={rows}
          loading={loading}
          cardAt={cardAt}
          firstRemote={firstRemote}
          remoteEnd={remoteEnd}
          openActions={
            <WorkspaceSwitcherOpenActions
              status={status}
              merged={cardMerged}
              disabled={busy !== null || acting}
              onReview={onReview}
              onDelete={onDelete}
            />
          }
        />
      </div>
    </div>
  );
}
