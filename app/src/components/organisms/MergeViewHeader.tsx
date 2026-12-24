import { Button } from "../atoms/Button";
import { MergeNotes } from "../molecules/MergeNotes";
import { MergeSideName } from "../molecules/MergeSideName";
import { Notice } from "../molecules/Notice";
import { remoteHost } from "../../utils/gitErrorMessages";
import { useMergeSides } from "../../contexts/MergeSidesContext";
import type { MergeViewHeaderProps } from "../../types";

/**
 * The merge view's header: what the merge is between, how many conflicts are
 * settled, the explanation when the copies share no history, what merged by
 * itself, the bulk choices and the last failure.
 */
export function MergeViewHeader({
  status,
  resolved,
  total,
  notes,
  error,
  disabled,
  canAcceptAll,
  onAcceptAll,
}: MergeViewHeaderProps) {
  const sides = useMergeSides();
  return (
    <header className="space-y-2 border-b border-border px-5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {sides === null ? (
          <p className="text-body text-text-secondary">
            This device <span aria-hidden="true">↔</span>{" "}
            {remoteHost(status.remoteUrl) ?? "the remote"}
            <span className="sr-only"> are being merged</span>
          </p>
        ) : (
          <p className="rounded-(--aw-radius-md) bg-(--aw-branch-edge)/12 px-3 py-1.5 text-body text-text-primary">
            You are settling this on{" "}
            <strong className="font-semibold">
              <MergeSideName>{sides.ours}</MergeSideName>
            </strong>
            .{" "}
            <MergeSideName>{sides.theirs}</MergeSideName> does not change until
            you merge.
          </p>
        )}
        <p
          role="status"
          aria-live="polite"
          className="text-xs font-medium text-text-primary"
        >
          {resolved} of {total} conflicts resolved
        </p>
      </div>
      {status.unrelatedHistory && (
        <p className="text-xs text-text-secondary">
          This device and the remote have no history in common, so every
          difference is listed. Nothing is pushed until every conflict is
          settled.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="xs"
          disabled={disabled || !canAcceptAll}
          onClick={() => onAcceptAll("ours")}
        >
          {sides === null ? (
            "Accept all yours"
          ) : (
            <span>
              Accept all from <MergeSideName>{sides.ours}</MergeSideName>
            </span>
          )}
        </Button>
        <Button
          variant="secondary"
          size="xs"
          disabled={disabled || !canAcceptAll}
          onClick={() => onAcceptAll("theirs")}
        >
          {sides === null ? (
            "Accept all remote"
          ) : (
            <span>
              Accept all from <MergeSideName>{sides.theirs}</MergeSideName>
            </span>
          )}
        </Button>
      </div>
      <MergeNotes notes={notes} />
      {error !== null && <Notice tone="error">{error}</Notice>}
    </header>
  );
}
