import { useState } from "react";
import { GitMerge, GitPullRequest, ArrowDownToLine } from "lucide-react";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Notice } from "../molecules/Notice";
import { CheckboxOption } from "../molecules/CheckboxOption";
import { BranchOutcomeNotice } from "./BranchOutcomeNotice";
import type { BranchActionKind } from "../../types";
import type { BranchReview } from "@shared/types/BranchReview";
import type { GitIdentity } from "@shared/types/GitIdentity";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { BranchAction } from "../../types/BranchAction";
import type { BranchOutcome } from "../../types/BranchOutcome";
import type { BranchReviewFeed } from "../../types/BranchReviewFeed";

const RUNNING: Record<BranchActionKind, string> = {
  merge: "Merging…",
  update: "Updating this branch…",
  pullRequest: "Opening the pull request page…",
  sync: "Syncing…",
  openBase: "Opening the main branch…",
};

interface BranchReviewActionsProps {
  readonly review: BranchReview;
  readonly status: WorkspaceGitStatus;
  /** A later review differs from the one on screen: nothing goes on until it is shown. */
  readonly changed: BranchReviewFeed["changed"];
  readonly running: BranchAction | null;
  readonly outcome: BranchOutcome | null;
  readonly onStart: (
    kind: BranchActionKind,
    identity?: GitIdentity,
    deleteBranch?: boolean,
  ) => void;
  readonly onShowChanges: () => void;
  readonly onResolve: () => void;
  readonly onDelete: () => void;
}

/** Merge, update or pull request, whichever the branch is ready for, and what the last one said. */
export function BranchReviewActions({
  review,
  status,
  changed,
  running,
  outcome,
  onStart,
  onShowChanges,
  onResolve,
  onDelete,
}: BranchReviewActionsProps) {
  const [deleteBranch, setDeleteBranch] = useState(true);
  const { baseBranch, behind, canMerge, merged } = review;
  const busy = running !== null;
  const stale = changed !== null;
  const merging = status.state === "merging";
  const code = outcome?.refusal?.code;
  // The notice carries the way on, in place of buttons that would only repeat the refusal.
  const replaced =
    !stale && (code === "push_refused" || code === "nothing_to_merge");
  const behindFirst = canMerge && behind > 0;
  // Not said: what the page already offers or says itself, and a merge that is gone.
  const said =
    (merged && code === "nothing_to_merge") ||
    (!merging && code === "merging") ||
    (stale && code === "changed")
      ? null
      : outcome;

  // A double click must not land on the button that took the last one's place.
  const once = (act: () => void) => (event: React.MouseEvent) => {
    if (event.detail <= 1) act();
  };

  const pullRequest = status.remoteUrl !== null && (
    <Button
      variant="secondary"
      icon={<GitPullRequest className="h-4 w-4" aria-hidden="true" />}
      disabled={busy || stale}
      loading={running?.kind === "pullRequest"}
      onClick={once(() => onStart("pullRequest"))}
    >
      Open pull request
    </Button>
  );

  const buttons = () => {
    if (merging)
      return (
        <>
          <p className="w-full text-body text-text-secondary">
            A merge is waiting for your decisions.
          </p>
          <Button fullWidth onClick={onResolve}>
            Resolve merge
          </Button>
        </>
      );
    if (merged)
      return (
        <>
          <p className="w-full text-body text-text-secondary">
            This branch&apos;s work is already on {baseBranch}.
          </p>
          <Button fullWidth disabled={busy || stale} onClick={once(onDelete)}>
            Delete branch…
          </Button>
        </>
      );
    if (!canMerge)
      return (
        <p className="text-body text-text-secondary">
          Nothing to merge yet. {baseBranch} already has everything on this branch.
        </p>
      );
    if (behindFirst)
      return (
        <>
          <Button
            className="flex-1"
            icon={<ArrowDownToLine className="h-4 w-4" aria-hidden="true" />}
            disabled={busy || stale}
            loading={running?.kind === "update"}
            onClick={once(() => onStart("update"))}
          >
            Update from {baseBranch}
          </Button>
          {pullRequest}
        </>
      );
    return (
      <>
        <Button
          className="flex-1"
          icon={<GitMerge className="h-4 w-4" aria-hidden="true" />}
          disabled={busy || stale}
          loading={running?.kind === "merge"}
          onClick={once(() => onStart("merge", undefined, deleteBranch))}
        >
          Merge into {baseBranch}
        </Button>
        {pullRequest}
      </>
    );
  };

  return (
    <div className="space-y-3">
      {!replaced && !merging && canMerge && !behindFirst && (
        <CheckboxOption
          label="Delete the branch after merging"
          checked={deleteBranch}
          onChange={setDeleteBranch}
        />
      )}
      {(!replaced || merged) && (
        <div className="flex flex-wrap gap-2">{buttons()}</div>
      )}
      {running !== null && (
        <p role="status" className="flex items-center gap-2 text-xs text-text-secondary">
          <Spinner size="sm" />
          {RUNNING[running.kind]}
        </p>
      )}
      {stale && (
        <Notice
          tone="warning"
          live
          action={
            <Button variant="secondary" size="xs" onClick={onShowChanges}>
              {changed === "entries" ? "Show the changes" : "Check again"}
            </Button>
          }
        >
          {changed === "entries"
            ? "This branch changed while you were looking. Look at it again before going on."
            : "Something changed that APIWeave can't point to. Check the list again."}
        </Notice>
      )}
      {said !== null && (
        <BranchOutcomeNotice
          outcome={said}
          baseBranch={baseBranch}
          busy={busy || stale}
          onStart={(kind, identity) => onStart(kind, identity, deleteBranch)}
          onResolve={onResolve}
          onDelete={onDelete}
        />
      )}
    </div>
  );
}
