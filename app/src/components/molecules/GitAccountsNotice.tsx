import { Spinner } from "../atoms/Spinner";
import { Notice } from "./Notice";
import type { GitAccountsNoticeProps } from "../../types";

/**
 * Where a list of `gh`/`glab` accounts stands, said rather than left as an
 * empty list: still being asked, none signed in, or what went wrong asking.
 * A live region, so the change from asking to answered is announced.
 */
export function GitAccountsNotice({ loaded, empty, emptyText, problems }: GitAccountsNoticeProps) {
  return (
    <div aria-live="polite" className="space-y-1">
      {!loaded && (
        <div className="flex items-center gap-2 text-xs text-text-secondary">
          <Spinner size="sm" />
          Checking your GitHub and GitLab sign-ins…
        </div>
      )}
      {loaded && empty && emptyText !== null && <p className="text-body text-text-secondary">{emptyText}</p>}
      {problems.map((problem) => (
        <Notice key={problem} tone="warning">
          {problem}
        </Notice>
      ))}
    </div>
  );
}
