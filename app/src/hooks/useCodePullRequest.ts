import { useEffect, useState } from "react";
import type { CodePullRequest } from "@shared/types/CodePullRequest";
import { git } from "../utils/apiweaveClient";

/**
 * The code branch's pull request, asked in the background for a workspace whose
 * open `branch` is not its main one (`workspaceId` null otherwise). Null until
 * it answers, and for every failure.
 */
export function useCodePullRequest(
  workspaceId: string | null,
  branch: string,
): CodePullRequest | null {
  const [answer, setAnswer] = useState<{
    readonly of: string;
    readonly pullRequest: CodePullRequest | null;
  } | null>(null);
  const of = `${workspaceId}\n${branch}`;

  useEffect(() => {
    if (workspaceId === null) return;
    let live = true;
    git
      .codePullRequest(workspaceId)
      .then((pullRequest) => {
        if (live) setAnswer({ of: `${workspaceId}\n${branch}`, pullRequest });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [workspaceId, branch]);

  return answer?.of === of ? answer.pullRequest : null;
}
