import { useState } from "react";
import { Button } from "../atoms/Button";
import { Spinner } from "../atoms/Spinner";
import { Notice } from "../molecules/Notice";
import { CheckboxOption } from "../molecules/CheckboxOption";
import { BranchOutcomeNotice } from "./BranchOutcomeNotice";
import { BranchReviewButtons } from "./BranchReviewButtons";
import type { BranchActionKind } from "../../types";
import type { BranchReview } from "@shared/types/BranchReview";
import type { GitBranchRefusal } from "@shared/types/GitBranchRefusal";
import type { GitIdentity } from "@shared/types/GitIdentity";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { BranchAction } from "../../types/BranchAction";
import type { BranchOutcome } from "../../types/BranchOutcome";
import type { BranchReviewFeed } from "../../types/BranchReviewFeed";
import { appName } from "@shared/utils/appName";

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

/** The last outcome, unless the page already offers or says it itself, or its merge is gone. */
function outcomeToSay(
  outcome: BranchOutcome | null,
  now: {
    readonly merged: boolean;
    readonly merging: boolean;
    readonly stale: boolean;
  },
): BranchOutcome | null {
  const unsaid: Partial<Record<GitBranchRefusal["code"], boolean>> = {
    nothing_to_merge: now.merged,
    merging: !now.merging,
    changed: now.stale,
  };
  const code = outcome?.refusal?.code;
  return code !== undefined && unsaid[code] === true ? null : outcome;
}

/**
 * What is offered above the notices. A refusal whose notice carries the way on
 * replaces the buttons, which would only repeat it.
 */
function waysOn(
  { behind, canMerge, merged }: BranchReview,
  outcome: BranchOutcome | null,
  { merging, stale }: { readonly merging: boolean; readonly stale: boolean },
) {
  const code = outcome?.refusal?.code;
  const replaced =
    !stale && (code === "push_refused" || code === "nothing_to_merge");
  const behindFirst = canMerge && behind > 0;
  return {
    behindFirst,
    offersDelete: !replaced && !merging && canMerge && !behindFirst,
    offersButtons: !replaced || merged,
  };
}

function StaleNotice({
  changed,
  onShowChanges,
}: {
  readonly changed: NonNullable<BranchReviewFeed["changed"]>;
  readonly onShowChanges: () => void;
}) {
  return (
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
        : `Something changed that ${appName()} can't point to. Check the list again.`}
    </Notice>
  );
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
  const { baseBranch, canMerge, merged } = review;
  const busy = running !== null;
  const stale = changed !== null;
  const merging = status.state === "merging";
  const { behindFirst, offersDelete, offersButtons } = waysOn(review, outcome, {
    merging,
    stale,
  });
  const said = outcomeToSay(outcome, { merged, merging, stale });

  return (
    <div className="space-y-3">
      {offersDelete && (
        <CheckboxOption
          label="Delete the branch after merging"
          checked={deleteBranch}
          onChange={setDeleteBranch}
        />
      )}
      {offersButtons && (
        <div className="flex flex-wrap gap-2">
          <BranchReviewButtons
            baseBranch={baseBranch}
            merging={merging}
            merged={merged}
            canMerge={canMerge}
            hasRemote={status.remoteUrl !== null}
            behindFirst={behindFirst}
            disabled={busy || stale}
            running={running?.kind}
            onUpdate={() => onStart("update")}
            onMerge={() => onStart("merge", undefined, deleteBranch)}
            onPullRequest={() => onStart("pullRequest")}
            onResolve={onResolve}
            onDelete={onDelete}
          />
        </div>
      )}
      {running !== null && (
        <p role="status" className="flex items-center gap-2 text-xs text-text-secondary">
          <Spinner size="sm" />
          {RUNNING[running.kind]}
        </p>
      )}
      {changed !== null && (
        <StaleNotice changed={changed} onShowChanges={onShowChanges} />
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
