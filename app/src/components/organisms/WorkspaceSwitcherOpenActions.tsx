import {
  ArrowDownToLine,
  GitMerge,
  GitPullRequest,
  Trash2,
} from "lucide-react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Button } from "../atoms/Button";
import { CodePullRequestLink } from "../molecules/CodePullRequestLink";
import { useCodePullRequest } from "../../hooks/useCodePullRequest";
import { pullRequestAge } from "../../utils/pullRequestAge";
import type { BranchActionKind } from "../../types/BranchActionKind";

interface WorkspaceSwitcherOpenActionsProps {
  readonly status: WorkspaceGitStatus;
  /** Its work is already on the main branch. */
  readonly merged: boolean;
  readonly disabled: boolean;
  /** Open the review page, and run `kind` there. */
  readonly onReview: (kind?: BranchActionKind) => void;
  readonly onDelete: (branch: string) => void;
}

/** The open branch's actions: under its row, and outside any listbox. */
export function WorkspaceSwitcherOpenActions({
  status,
  merged,
  disabled,
  onReview,
  onDelete,
}: WorkspaceSwitcherOpenActionsProps) {
  // Mounted only while the menu shows the open branch off the main one.
  const pullRequest = useCodePullRequest(status.workspaceId, status.branch);
  const age = pullRequest === null ? "" : pullRequestAge(pullRequest);
  return (
    <>
      {merged && (
        <p className="px-2 pb-1.5 text-xs text-text-secondary">
          This branch&apos;s work is already on {status.baseBranch}.
        </p>
      )}
      {pullRequest?.state === "merged" && (
        <p className="px-2 pb-1.5 text-xs break-words text-text-secondary">
          Code branch merged{age === "" ? "" : ` ${age}`} (
          <CodePullRequestLink pullRequest={pullRequest} withRepository />
          )
        </p>
      )}
      <div className="flex flex-wrap gap-1.5 px-2 pb-2">
        <Button
          size="xs"
          icon={<GitMerge className="h-3.5 w-3.5" aria-hidden="true" />}
          disabled={disabled}
          onClick={() => onReview()}
        >
          Review and merge
        </Button>
        {merged ? (
          <Button
            variant="secondary"
            size="xs"
            icon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
            disabled={disabled}
            onClick={() => onDelete(status.branch)}
          >
            Delete branch
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              size="xs"
              icon={
                <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />
              }
              disabled={disabled}
              onClick={() => onReview("update")}
            >
              Update from {status.baseBranch}
            </Button>
            {status.remoteUrl !== null && (
              <Button
                variant="secondary"
                size="xs"
                icon={
                  <GitPullRequest className="h-3.5 w-3.5" aria-hidden="true" />
                }
                disabled={disabled}
                onClick={() => onReview("pullRequest")}
              >
                Open pull request
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
