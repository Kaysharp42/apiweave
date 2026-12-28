import type { ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { Button } from "../atoms/Button";
import { Notice } from "../molecules/Notice";
import { GitAuthorForm } from "./GitAuthorForm";
import type { GitBranchRefusal } from "@shared/types/GitBranchRefusal";
import type { GitIdentity } from "@shared/types/GitIdentity";
import type { BranchActionKind } from "../../types/BranchActionKind";
import type { BranchOutcome } from "../../types/BranchOutcome";
import { appName } from "@shared/utils/appName";

interface BranchOutcomeNoticeProps {
  readonly outcome: BranchOutcome;
  readonly baseBranch: string;
  readonly busy: boolean;
  readonly onStart: (kind: BranchActionKind, identity?: GitIdentity) => void;
  readonly onResolve: () => void;
  readonly onDelete: () => void;
}

/** The buttons that get past what the last action said, if anything here does. */
function NextStep({
  outcome,
  baseBranch,
  busy,
  onStart,
  onResolve,
  onDelete,
}: BranchOutcomeNoticeProps) {
  const navigate = useNavigate();
  const { orgSlug, workspaceSlug } = useParams();
  const { refusal, error, kind } = outcome;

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
  const retry = () => again("Try again");

  const byCode: Partial<Record<GitBranchRefusal["code"], () => ReactNode>> = {
    behind_base: () =>
      step(`Update from ${baseBranch}`, () => onStart("update"), "primary"),
    base_diverged: () =>
      step(`Open ${baseBranch}`, () => onStart("openBase"), "primary"),
    branch_diverged: () => step("Sync", () => onStart("sync"), "primary"),
    offline: () => again("Retry"),
    push_refused: () => (
      <>
        {step("Open pull request", () => onStart("pullRequest"), "primary")}
        {retry()}
      </>
    ),
    nothing_to_merge: () => step("Delete branch…", onDelete, "primary"),
    merging: () => step("Resolve merge", onResolve, "primary"),
    no_remote: () =>
      step("Version history", () =>
        navigate(`/${orgSlug}/${workspaceSlug}/settings/version-history`),
      ),
    busy: retry,
    edited: retry,
    remote_moved: retry,
    push_failed: retry,
    unknown_host: retry,
  };

  const forRefusal = () => refusal && byCode[refusal.code]?.();
  const next = error !== undefined ? retry() : forRefusal();
  if (next === undefined) return null;
  return <div className="flex flex-wrap gap-2">{next}</div>;
}

function outcomeText({ refusal, error, notice }: BranchOutcome) {
  if (refusal?.code === "changed")
    return `Something changed that ${appName()} can't point to. Check the list again.`;
  return refusal?.message ?? error ?? notice;
}

function RefusalDetails({ details }: { readonly details: string }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs text-text-secondary">
        Details
      </summary>
      <pre className="mt-1 max-h-40 overflow-auto font-mono text-2xs break-words whitespace-pre-wrap text-text-secondary">
        {details}
      </pre>
    </details>
  );
}

/** Why the last action did nothing, and the step that gets past it. */
export function BranchOutcomeNotice(props: BranchOutcomeNoticeProps) {
  const { outcome, busy, onStart } = props;
  const { refusal, error, kind } = outcome;

  return (
    <div className="space-y-2">
      <Notice tone={error !== undefined ? "error" : "warning"} live>
        {outcomeText(outcome)}
        {refusal?.details !== undefined && (
          <RefusalDetails details={refusal.details} />
        )}
      </Notice>
      {refusal?.code === "author_needed" && (
        <GitAuthorForm
          busy={busy}
          onCommit={async ({ identity }) => {
            onStart(kind, identity);
            return true;
          }}
        />
      )}
      <NextStep {...props} />
    </div>
  );
}
