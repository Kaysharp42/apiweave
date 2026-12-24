import {
  ArrowDownToLine,
  CircleCheck,
  CircleDashed,
  KeyRound,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import type { BranchReview } from "@shared/types/BranchReview";

function Check({
  icon: Icon,
  tone = "text-text-secondary",
  title,
  children,
  action,
}: {
  readonly icon: LucideIcon;
  readonly tone?: string;
  readonly title: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-text-primary">{title}</p>
        <div className="text-xs break-words text-text-secondary">{children}</div>
      </div>
      {action}
    </li>
  );
}

interface BranchReviewChecksProps {
  readonly review: BranchReview;
  readonly onOpen: (workflowId: string) => void;
}

/** What is worth knowing before a merge. These inform; none of them blocks. */
export function BranchReviewChecks({ review, onOpen }: BranchReviewChecksProps) {
  const runnable = review.changes.filter(
    (change) => change.kind === "workflow" && change.change !== "deleted",
  );
  const problems = runnable.flatMap((change) => {
    const run = change.lastRun;
    const why =
      run === null
        ? "has not run on this branch"
        : run.editedSince
          ? "was edited since its last run"
          : run.status === "completed"
            ? null
            : run.status === "running" || run.status === "pending"
              ? "is still running"
              : "did not pass its last run";
    return why === null ? [] : [{ change, why }];
  });
  const [problem] = problems;
  const passed = runnable.length - problems.length;
  const { behind, baseBranch, secrets } = review;

  return (
    <Card flush>
      <ul aria-label="Checks" className="divide-y divide-border">
        {runnable.length > 0 && (
          <Check
            icon={problem === undefined ? CircleCheck : CircleDashed}
            tone={problem === undefined ? "text-status-success" : "text-status-warning"}
            title={`${passed} of ${runnable.length} ${runnable.length === 1 ? "workflow" : "workflows"} passed`}
            action={
              problem?.change.recordId != null && (
                <Button
                  variant="secondary"
                  size="xs"
                  title={`Open ${problem.change.name}`}
                  onClick={() => onOpen(problem.change.recordId!)}
                >
                  <span className="max-w-28 truncate">
                    Open {problem.change.name}
                  </span>
                </Button>
              )
            }
          >
            {problem === undefined
              ? "Each ran on this branch after its last edit."
              : `${problem.change.name} ${problem.why}.`}
          </Check>
        )}
        {review.merged ? null : behind > 0 ? (
          <Check
            icon={ArrowDownToLine}
            tone="text-status-info"
            title={`${baseBranch} has ${behind} new ${behind === 1 ? "change" : "changes"}`}
          >
            Update from {baseBranch} before merging.
          </Check>
        ) : (
          <Check
            icon={CircleCheck}
            tone="text-status-success"
            title={`Up to date with ${baseBranch}`}
          />
        )}
        {secrets.length > 0 && (
          <Check
            icon={KeyRound}
            tone="text-status-warning"
            title={`${secrets.length} ${secrets.length === 1 ? "secret" : "secrets"} to set up`}
          >
            {secrets.map(({ name, state }) => (
              <p key={name}>
                {name}{" "}
                {state === "missing"
                  ? "has no value on this computer."
                  : "is only on this computer. Teammates add their own."}
              </p>
            ))}
          </Check>
        )}
        {!review.merged && review.upgradesBase && (
          <Check
            icon={TriangleAlert}
            tone="text-status-warning"
            title={`Merging upgrades ${baseBranch}`}
          >
            After merging, APIWeave 1.6 and earlier, also in CI, can no longer
            open {baseBranch}.
          </Check>
        )}
      </ul>
    </Card>
  );
}
