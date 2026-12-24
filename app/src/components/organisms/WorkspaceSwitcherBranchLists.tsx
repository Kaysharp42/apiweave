import type { ReactNode } from "react";
import { Spinner } from "../atoms/Spinner";

interface WorkspaceSwitcherBranchListsProps {
  /** Prefix of the lists' ids. */
  readonly id: string;
  readonly workspaceName: string;
  readonly remoteHeading: string;
  readonly rows: readonly ReactNode[];
  /** The open branch off the main one, -1 for none. */
  readonly cardAt: number;
  /** The run of rows only on the remote, -1 for none. */
  readonly firstRemote: number;
  readonly remoteEnd: number;
  readonly openActions: ReactNode;
  /** The list has not been read yet. */
  readonly loading: boolean;
}

/**
 * The branch rows. The open branch off the main one is a listbox of its own, so
 * that its buttons can follow it.
 */
export function WorkspaceSwitcherBranchLists({
  id,
  workspaceName,
  remoteHeading,
  rows,
  cardAt,
  firstRemote,
  remoteEnd,
  openActions,
  loading,
}: WorkspaceSwitcherBranchListsProps) {
  return (
    <>
      {cardAt >= 0 && (
        <>
          {cardAt > 0 && (
            <div id={`${id}-before`} role="listbox" aria-label="Exact match">
              {rows.slice(0, cardAt)}
            </div>
          )}
          <div className="mb-1 rounded-(--aw-radius-md) bg-(--aw-branch-edge)/12">
            <div id={`${id}-open`} role="listbox" aria-label="Open branch">
              {rows[cardAt]}
            </div>
            {openActions}
          </div>
        </>
      )}
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={`Branches of ${workspaceName}`}
      >
        {firstRemote < 0 ? (
          rows.slice(cardAt + 1)
        ) : (
          <>
            {rows.slice(cardAt + 1, firstRemote)}
            <div role="group" aria-label={remoteHeading}>
              <div
                aria-hidden="true"
                className="px-2 pb-1 pt-2 text-2xs font-semibold text-text-secondary"
              >
                {remoteHeading}
              </div>
              {rows.slice(firstRemote, remoteEnd)}
            </div>
            {rows.slice(remoteEnd)}
          </>
        )}
      </div>
      {loading && (
        <p className="flex items-center gap-2 px-2 py-2 text-xs text-text-secondary">
          <Spinner size="sm" />
          Reading the branches…
        </p>
      )}
    </>
  );
}

/** The ids of the lists, for the field that controls them. */
export function branchListIds(id: string, cardAt: number): string {
  const open = cardAt >= 0 ? `${id}-open` : null;
  const before = cardAt > 0 ? `${id}-before` : null;
  return [before, open, `${id}-list`].filter(Boolean).join(" ");
}
