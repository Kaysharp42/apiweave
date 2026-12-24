import { useNavigate, useParams } from "react-router";
import { Button } from "../atoms/Button";
import { Notice } from "../molecules/Notice";
import { GitAuthorForm } from "./GitAuthorForm";
import type { GitIdentity } from "@shared/types/GitIdentity";
import type { BranchActionKind } from "../../types/BranchActionKind";
import type { BranchOutcome } from "../../types/BranchOutcome";

interface BranchOutcomeNoticeProps {
  readonly outcome: BranchOutcome;
  readonly baseBranch: string;
  readonly busy: boolean;
  readonly onStart: (kind: BranchActionKind, identity?: GitIdentity) => void;
  readonly onResolve: () => void;
  readonly onDelete: () => void;
}

/** Why the last action did nothing, and the step that gets past it. */
export function BranchOutcomeNotice({
  outcome,
  baseBranch,
  busy,
  onStart,
  onResolve,
  onDelete,
}: BranchOutcomeNoticeProps) {
  const navigate = useNavigate();
  const { orgSlug, workspaceSlug } = useParams();
  const { refusal, error, notice, kind } = outcome;
  const code = refusal?.code;

  const step = (
    label: string,
    onClick: () => void,
    variant: "primary" | "secondary" = "secondary",
  ) => (
    <Button variant={variant} size="sm" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  );
  const again = (label: string) => step(label, () => onStart(kind));

  const next = (() => {
    if (error !== undefined) return again("Try again");
    switch (code) {
      case "behind_base":
        return step(`Update from ${baseBranch}`, () => onStart("update"), "primary");
      case "base_diverged":
        return step(`Open ${baseBranch}`, () => onStart("openBase"), "primary");
      case "branch_diverged":
        return step("Sync", () => onStart("sync"), "primary");
      case "offline":
        return again("Retry");
      case "push_refused":
        return (
          <>
            {step("Open pull request", () => onStart("pullRequest"), "primary")}
            {again("Try again")}
          </>
        );
      case "nothing_to_merge":
        return step("Delete branch…", onDelete, "primary");
      case "merging":
        return step("Resolve merge", onResolve, "primary");
      case "no_remote":
        return step("Version history", () =>
          navigate(`/${orgSlug}/${workspaceSlug}/settings/version-history`),
        );
      case "busy":
      case "edited":
      case "remote_moved":
      case "push_failed":
      case "unknown_host":
        return again("Try again");
      default:
        return null;
    }
  })();

  return (
    <div className="space-y-2">
      <Notice tone={error !== undefined ? "error" : "warning"} live>
        {code === "changed"
          ? "Something changed that APIWeave can't point to. Check the list again."
          : (refusal?.message ?? error ?? notice)}
        {refusal?.details !== undefined && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-text-secondary">
              Details
            </summary>
            <pre className="mt-1 max-h-40 overflow-auto font-mono text-2xs break-words whitespace-pre-wrap text-text-secondary">
              {refusal.details}
            </pre>
          </details>
        )}
      </Notice>
      {code === "author_needed" && (
        <GitAuthorForm
          busy={busy}
          onCommit={async ({ identity }) => {
            onStart(kind, identity);
            return true;
          }}
        />
      )}
      {next !== null && <div className="flex flex-wrap gap-2">{next}</div>}
    </div>
  );
}
