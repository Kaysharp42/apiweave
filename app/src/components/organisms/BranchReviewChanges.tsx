import type { BranchReviewChange } from "@shared/types/BranchReviewChange";
import { Badge } from "../atoms/Badge";
import { RunStatusGlyph } from "../atoms/RunStatusGlyph";
import { PENDING_CHANGE_ICONS } from "../../constants/pendingChangeIcons";
import { Card } from "../molecules/Card";
import { RUN_STATUS_BADGE } from "../../constants/runStatus";
import { formatRunRelativeTime } from "../../utils/formatRunTime";
import { groupBranchChanges } from "../../utils/groupBranchChanges";
import type { RunSummary } from "@shared/types/RunSummary";
import type { BranchReviewFeed, LoadedBranchReview } from "../../types";

const CHANGE_LABELS = { added: "New", changed: "Changed", deleted: "Deleted" };

const KIND_LABELS = {
  workspace: "Workspace",
  project: "Project",
  workflow: "Workflow",
  environment: "Environment",
  preset: "Node preset",
};

const FOCUS =
  "rounded-(--aw-radius-sm) focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-2";

interface BranchReviewChangesProps {
  readonly loaded: LoadedBranchReview;
  readonly marks: BranchReviewFeed["marks"];
  readonly onOpen: (workflowId: string, runId?: string) => void;
}

function LastRun({
  change,
  onOpen,
}: {
  readonly change: BranchReviewChange;
  readonly onOpen: BranchReviewChangesProps["onOpen"];
}) {
  const { lastRun, recordId } = change;
  if (change.kind !== "workflow" || change.change === "deleted" || recordId === null)
    return null;
  if (lastRun === null)
    return (
      <span className="flex items-center gap-1.5 text-xs text-text-secondary">
        <RunStatusGlyph status="none" />
        Not run on this branch
      </span>
    );
  const status = lastRun.status as RunSummary["status"];
  return (
    <span className="flex flex-col items-end gap-0.5">
      <button
        type="button"
        onClick={() => onOpen(recordId, lastRun.runId)}
        aria-label={`Open the run of ${change.name}: ${RUN_STATUS_BADGE[status].label} ${formatRunRelativeTime(lastRun.startedAt)}`}
        className={`flex cursor-pointer items-center gap-1.5 text-xs text-text-primary hover:underline ${FOCUS}`}
      >
        <RunStatusGlyph status={status} />
        {RUN_STATUS_BADGE[status].label} {formatRunRelativeTime(lastRun.startedAt)}
      </button>
      {lastRun.editedSince && (
        <span className="text-2xs text-status-warning">
          Edited since that run
        </span>
      )}
    </span>
  );
}

/** Told apart by glyph, word and wash; violet is kept for "not on main". */
const CHANGE_BADGES = {
  added: "success",
  changed: "secondary",
  deleted: "error",
} as const;

function ChangeLabel({ change }: { readonly change: keyof typeof CHANGE_LABELS }) {
  const Icon = PENDING_CHANGE_ICONS[change];
  return (
    <Badge variant={CHANGE_BADGES[change]} className="w-20 justify-center">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {CHANGE_LABELS[change]}
    </Badge>
  );
}

function Mark({ mark }: { readonly mark: "new" | "edited" | undefined }) {
  if (mark === undefined) return null;
  return (
    <span className="text-xs font-semibold text-status-warning not-first:ml-1.5">
      {mark === "new" ? "New since you looked" : "Edited since you looked"}
    </span>
  );
}

/** What the branch changed, by project and kind, each workflow with its last run here. */
export function BranchReviewChanges({
  loaded,
  marks,
  onOpen,
}: BranchReviewChangesProps) {
  const groups = groupBranchChanges(loaded);
  const { files } = loaded.review;
  if (groups.length === 0 && files.length === 0)
    return (
      <Card>
        <p className="text-body text-text-secondary">
          This branch has no changes.
        </p>
      </Card>
    );
  return (
    <Card flush>
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h2 className="px-4 pt-3 pb-1 text-2xs font-semibold text-text-secondary">
            {group.title}
          </h2>
          <ul className="divide-y divide-border">
            {group.changes.map((change) => {
              const mark = marks.get(change.path);
              const openable =
                change.kind === "workflow" &&
                change.change !== "deleted" &&
                change.recordId !== null;
              return (
                <li
                  key={change.path}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
                >
                  <ChangeLabel change={change.change} />
                  <span className="flex min-w-40 flex-1 flex-col items-start">
                    {openable ? (
                      <button
                        type="button"
                        onClick={() => onOpen(change.recordId!)}
                        className={`max-w-full cursor-pointer truncate text-left text-body font-medium text-text-primary hover:underline ${FOCUS}`}
                        title={change.name}
                      >
                        {change.name}
                      </button>
                    ) : (
                      <span
                        className="max-w-full truncate text-body font-medium text-text-primary"
                        title={change.name}
                      >
                        {change.name}
                      </span>
                    )}
                    {/* Under a kind's own heading, naming the kind again says nothing. */}
                    {(group.project || mark !== undefined) && (
                      <span className="text-xs text-text-secondary">
                        {group.project && KIND_LABELS[change.kind]}
                        <Mark mark={mark} />
                      </span>
                    )}
                  </span>
                  <LastRun change={change} onOpen={onOpen} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {files.length > 0 && (
        <section aria-label="Other files">
          <h2 className="px-4 pt-3 pb-1 text-2xs font-semibold text-text-secondary">
            Other files
          </h2>
          <ul className="divide-y divide-border">
            {files.map(({ path, change }) => (
              <li key={path} className="flex items-center gap-x-3 px-4 py-2.5">
                <ChangeLabel change={change} />
                <span className="min-w-0 flex-1 font-mono text-xs break-all text-text-primary">
                  {path}
                </span>
                <Mark mark={marks.get(path)} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}
