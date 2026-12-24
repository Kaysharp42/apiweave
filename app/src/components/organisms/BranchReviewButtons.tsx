import type { MouseEvent } from "react";
import { ArrowDownToLine, GitMerge, GitPullRequest } from "lucide-react";
import { Button } from "../atoms/Button";
import type { BranchActionKind } from "../../types/BranchActionKind";

// A double click must not land on the button that took the last one's place.
const once = (act: () => void) => (event: MouseEvent) => {
  if (event.detail <= 1) act();
};

interface WayOnProps {
  readonly baseBranch: string;
  readonly hasRemote: boolean;
  /** The main branch moved on: update from it before merging. */
  readonly behindFirst: boolean;
  /** Nothing can be started now. */
  readonly disabled: boolean;
  readonly running: BranchActionKind | undefined;
  readonly onUpdate: () => void;
  readonly onMerge: () => void;
  readonly onPullRequest: () => void;
}

interface BranchReviewButtonsProps extends WayOnProps {
  readonly merging: boolean;
  readonly merged: boolean;
  readonly canMerge: boolean;
  readonly onResolve: () => void;
  readonly onDelete: () => void;
}

/** What the branch is ready for: resolve, delete, update or merge. */
export function BranchReviewButtons(props: BranchReviewButtonsProps) {
  const { merging, merged, canMerge, baseBranch, disabled } = props;
  if (merging)
    return (
      <>
        <p className="w-full text-body text-text-secondary">
          A merge is waiting for your decisions.
        </p>
        <Button fullWidth onClick={props.onResolve}>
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
        <Button fullWidth disabled={disabled} onClick={once(props.onDelete)}>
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
  return <WayOn {...props} />;
}

/** Update or merge, beside the pull request where there is a remote. */
function WayOn({
  baseBranch,
  hasRemote,
  behindFirst,
  disabled,
  running,
  onUpdate,
  onMerge,
  onPullRequest,
}: WayOnProps) {
  const next = behindFirst
    ? {
        kind: "update",
        Icon: ArrowDownToLine,
        label: `Update from ${baseBranch}`,
        act: onUpdate,
      }
    : {
        kind: "merge",
        Icon: GitMerge,
        label: `Merge into ${baseBranch}`,
        act: onMerge,
      };
  return (
    <>
      <Button
        // Keyed, so a press in progress is not carried to the other action.
        key={next.kind}
        className="flex-1"
        icon={<next.Icon className="h-4 w-4" aria-hidden="true" />}
        disabled={disabled}
        loading={running === next.kind}
        onClick={once(next.act)}
      >
        {next.label}
      </Button>
      {hasRemote && (
        <Button
          variant="secondary"
          icon={<GitPullRequest className="h-4 w-4" aria-hidden="true" />}
          disabled={disabled}
          loading={running === "pullRequest"}
          onClick={once(onPullRequest)}
        >
          Open pull request
        </Button>
      )}
    </>
  );
}
