import {
  ArrowDownToLine,
  CircleCheck,
  CircleDashed,
  GitPullRequest,
  KeyRound,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../atoms/Button";
import { Card } from "../molecules/Card";
import { CodePullRequestLink } from "../molecules/CodePullRequestLink";
import { pullRequestAge } from "../../utils/pullRequestAge";
import type { CodePullRequest } from "@shared/types/CodePullRequest";
import { branchRunProblem } from "../../utils/branchRunProblem";
import type { BranchReview } from "@shared/types/BranchReview";
import type { BranchReviewChange } from "@shared/types/BranchReviewChange";

function Check({
  icon: Icon,
  tone = "text-text-secondary",
  title,
  children,
  action,
}: {
  readonly icon: LucideIcon;
  readonly tone?: string;
  readonly title: ReactNode;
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

const counted = (count: number, noun: string): string =>
  count === 1 ? noun : `${noun}s`;

/** How many of the workflows the branch adds or changes passed here, with the way to the first that did not. */
function WorkflowsCheck({
  runnable,
  onOpen,
}: {
  readonly runnable: readonly BranchReviewChange[];
  readonly onOpen: (workflowId: string) => void;
}) {
  const problems = runnable.flatMap((change) => {
    const why = branchRunProblem(change.lastRun);
    return why === null ? [] : [{ change, why }];
  });
  const [problem] = problems;
  const passed = runnable.length - problems.length;
  const title = `${passed} of ${runnable.length} ${counted(runnable.length, "workflow")} passed`;

  if (problem === undefined)
    return (
      <Check icon={CircleCheck} tone="text-status-success" title={title}>
        Each ran on this branch after its last edit.
      </Check>
    );
  return (
    <Check
      icon={CircleDashed}
      tone="text-status-warning"
      title={title}
      action={<OpenButton change={problem.change} onOpen={onOpen} />}
    >
      {`${problem.change.name} ${problem.why}.`}
    </Check>
  );
}

function OpenButton({
  change,
  onOpen,
}: {
  readonly change: BranchReviewChange;
  readonly onOpen: (workflowId: string) => void;
}) {
  const { name, recordId } = change;
  if (recordId === null) return null;
  return (
    <Button
      variant="secondary"
      size="xs"
      title={`Open ${name}`}
      onClick={() => onOpen(recordId)}
    >
      <span className="max-w-28 truncate">Open {name}</span>
    </Button>
  );
}

/** Whether the main branch has moved on since this one left it. */
function BaseCheck({
  behind,
  baseBranch,
}: {
  readonly behind: number;
  readonly baseBranch: string;
}) {
  if (behind <= 0)
    return (
      <Check
        icon={CircleCheck}
        tone="text-status-success"
        title={`Up to date with ${baseBranch}`}
      />
    );
  return (
    <Check
      icon={ArrowDownToLine}
      tone="text-status-info"
      title={`${baseBranch} has ${behind} new ${counted(behind, "change")}`}
    >
      Update from {baseBranch} before merging.
    </Check>
  );
}

/** Where the code branch's pull request stands. A closed one says nothing. */
function CodeCheck({
  pullRequest,
}: {
  readonly pullRequest: CodePullRequest;
}) {
  const { state, repository } = pullRequest;
  if (state === "closed") return null;
  const merged = state === "merged";
  const link = <CodePullRequestLink pullRequest={pullRequest} />;
  const age = pullRequestAge(pullRequest);
  return (
    <Check
      icon={GitPullRequest}
      tone="text-(--aw-branch-edge)"
      title={
        merged ? <>Code: {link} merged</> : <>Code: {link} is still open</>
      }
    >
      {repository}
      {merged && age !== "" && `, ${age}`}
    </Check>
  );
}

function SecretsCheck({
  secrets,
}: {
  readonly secrets: BranchReview["secrets"];
}) {
  return (
    <Check
      icon={KeyRound}
      tone="text-status-warning"
      title={`${secrets.length} ${counted(secrets.length, "secret")} to set up`}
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
  );
}

interface BranchReviewChecksProps {
  readonly review: BranchReview;
  readonly pullRequest: CodePullRequest | null;
  readonly onOpen: (workflowId: string) => void;
}

/** What is worth knowing before a merge. These inform; none of them blocks. */
export function BranchReviewChecks({
  review,
  pullRequest,
  onOpen,
}: BranchReviewChecksProps) {
  const runnable = review.changes.filter(
    (change) => change.kind === "workflow" && change.change !== "deleted",
  );
  const { behind, baseBranch, secrets, merged, upgradesBase } = review;

  return (
    <Card flush>
      <ul aria-label="Checks" className="divide-y divide-border">
        {runnable.length > 0 && (
          <WorkflowsCheck runnable={runnable} onOpen={onOpen} />
        )}
        {!merged && <BaseCheck behind={behind} baseBranch={baseBranch} />}
        {pullRequest !== null && <CodeCheck pullRequest={pullRequest} />}
        {secrets.length > 0 && <SecretsCheck secrets={secrets} />}
        {!merged && upgradesBase && (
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
