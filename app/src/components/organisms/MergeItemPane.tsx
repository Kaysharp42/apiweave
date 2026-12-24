import type { GitMergeConflict } from "@shared/types/GitMergeConflict";
import type { MergeRecordCommits } from "@shared/types/MergeRecordCommits";
import { Badge } from "../atoms/Badge";
import { Button } from "../atoms/Button";
import { MergeFieldRow } from "../molecules/MergeFieldRow";
import { MergeSideName } from "../molecules/MergeSideName";
import { describeMergeCommit, mergeCommitSubject } from "../../utils/mergeCommits";
import { pickKey, resolutionOf } from "../../utils/mergePicks";
import { useMergeSides } from "../../contexts/MergeSidesContext";
import type { MergeItemPaneProps } from "../../types";

const KIND_LABELS: Readonly<Record<GitMergeConflict["kind"], string>> = {
  workspace: "Workspace",
  project: "Project",
  workflow: "Workflow",
  environment: "Environment",
  preset: "Preset",
  file: "File",
};

/**
 * The selected record or file: what it is, who last wrote each copy, the
 * choice for the whole item, and a row per conflicted field.
 */
export function MergeItemPane({
  group,
  picks,
  commits,
  commitDetailsUnavailable,
  disabled,
  onAcceptItem,
  onSide,
  onValue,
  onClear,
  onInvalidChange,
  onFocus,
}: MergeItemPaneProps) {
  const sides = useMergeSides();
  return (
    <section
      className="min-h-0 overflow-y-auto px-4 py-3"
      aria-label={`Conflicts in ${group.name}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" size="sm">
              {KIND_LABELS[group.kind]}
            </Badge>
            {group.kind === "file" ? (
              <code className="min-w-0 break-all text-xs text-text-primary">
                {group.name}
              </code>
            ) : (
              <span className="text-body font-semibold text-text-primary">
                {group.name}
              </span>
            )}
          </div>
          <CommitLines commits={commits} detailsFailed={commitDetailsUnavailable} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["ours", "theirs"] as const).map((side) => (
            <Button
              key={side}
              variant="secondary"
              size="xs"
              disabled={disabled}
              aria-label={
                sides === null
                  ? `Accept all ${side === "ours" ? "your" : "remote"} copies in ${group.name}`
                  : `Accept everything from ${sides[side]} in ${group.name}`
              }
              onClick={() => onAcceptItem(side)}
            >
              {sides === null ? (
                `Accept ${side === "ours" ? "yours" : "remote"}`
              ) : (
                <span>
                  Accept <MergeSideName>{sides[side]}</MergeSideName>
                </span>
              )}
            </Button>
          ))}
        </div>
      </div>
      <ul className="mt-3 space-y-3">
        {group.conflicts.map((conflict) => (
          <MergeFieldRow
            key={pickKey(conflict.recordId, conflict.path)}
            conflict={conflict}
            recordName={group.name}
            resolution={resolutionOf(picks, conflict)}
            disabled={disabled}
            onFocus={() => onFocus(conflict)}
            onSide={(side) => onSide(conflict.path, side)}
            onValue={(value) => onValue(conflict.path, value)}
            onClear={() => onClear(conflict.path)}
            onInvalidChange={(invalid) =>
              onInvalidChange(conflict.path, invalid)
            }
          />
        ))}
      </ul>
    </section>
  );
}

/** The two sides' last commits for the selected item, or why they are not shown. */
function CommitLines({
  commits,
  detailsFailed,
}: {
  readonly commits: MergeRecordCommits | undefined;
  readonly detailsFailed: boolean;
}) {
  const sides = useMergeSides();
  if (detailsFailed) {
    return (
      <p className="text-2xs italic text-text-secondary">
        Commit details unavailable
      </p>
    );
  }
  if (commits === undefined) return null;
  return (
    <div className="space-y-1">
      <CommitLine heading={sides?.ours ?? "Your copy"} commit={commits.ours} />
      <CommitLine heading={sides?.theirs ?? "Remote copy"} commit={commits.theirs} />
    </div>
  );
}

/** "Your copy · Ada Lovelace · 3f9a2c1 · 2026-10-20", and the commit's subject on the line below it. */
function CommitLine({
  heading,
  commit,
}: {
  readonly heading: string;
  readonly commit: MergeRecordCommits["ours"];
}) {
  const subject = mergeCommitSubject(commit);
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="truncate text-2xs text-text-secondary">
        {heading} · {describeMergeCommit(commit)}
      </p>
      {subject !== null && (
        <p
          className="truncate text-2xs text-text-secondary"
          title={subject}
        >
          {subject}
        </p>
      )}
    </div>
  );
}
