import { GitBranch, Plus, Trash2 } from "lucide-react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { IconButton } from "../atoms/IconButton";
import { Spinner } from "../atoms/Spinner";
import { formatRunRelativeTime } from "../../utils/formatRunTime";
import type { BranchEntry } from "../../types";

interface WorkspaceSwitcherBranchRowProps {
  readonly id: string;
  readonly entry: BranchEntry;
  readonly status: WorkspaceGitStatus;
  readonly query: string;
  readonly remoteHeading: string;
  readonly highlighted: boolean;
  /** The branch being opened; nothing else can be picked meanwhile. */
  readonly busy: string | null;
  /** A merge, update or pull request is under way. */
  readonly acting: boolean;
  readonly onHover: () => void;
  readonly onPick: (entry: BranchEntry) => void;
  readonly onDelete: (branch: string) => void;
}

/** What a row is to the workspace: which name it shows, and how it stands to the open and main branches. */
function describeRow(entry: BranchEntry, status: WorkspaceGitStatus) {
  const name = entry.kind === "branch" ? entry.branch.name : entry.name;
  const open = entry.kind === "branch" && name === status.branch;
  const offMain = entry.kind === "branch" && name !== status.baseBranch;
  return {
    name,
    open,
    /** The open branch off the main one, drawn with its actions. */
    card: open && status.branch !== status.baseBranch,
    offMain,
    deletable: offMain && !open,
  };
}

function optionClass(
  card: boolean,
  deletable: boolean,
  highlighted: boolean,
): string {
  const highlight = card
    ? "ring-1 ring-inset ring-(--aw-branch-edge)/50"
    : "bg-surface-hover";
  return [
    "flex w-full cursor-pointer items-center gap-2.5 rounded-(--aw-radius-md) px-2 text-left disabled:cursor-wait",
    card ? "py-2.5" : "py-1.5",
    deletable ? "pr-9" : "",
    highlighted ? highlight : "",
  ].join(" ");
}

/** Where a branch is, when its place in the list does not say, and who last wrote to it. */
function branchDetails(
  branch: Extract<BranchEntry, { kind: "branch" }>["branch"],
  status: WorkspaceGitStatus,
  query: string,
  remoteHeading: string,
): string {
  const { name, local, lastAuthor, lastCommitAt } = branch;
  // An exact match leads the list, above the group that says where it is.
  const remote =
    !local && name === query.trim() && name !== status.branch
      ? `${remoteHeading} · `
      : "";
  const merged =
    branch.merged === true && !isCard(name, status)
      ? `On ${status.baseBranch} · `
      : "";
  const at = lastCommitAt === "" ? "" : formatRunRelativeTime(lastCommitAt);
  return remote + merged + [lastAuthor, at].filter(Boolean).join(" · ");
}

function isCard(name: string, status: WorkspaceGitStatus): boolean {
  return name === status.branch && status.branch !== status.baseBranch;
}

/** One branch, or the offer to create one, with the button that deletes it. */
export function WorkspaceSwitcherBranchRow({
  id,
  entry,
  status,
  query,
  remoteHeading,
  highlighted,
  busy,
  acting,
  onHover,
  onPick,
  onDelete,
}: WorkspaceSwitcherBranchRowProps) {
  const { name, open, card, offMain, deletable } = describeRow(entry, status);
  const Icon = entry.kind === "create" ? Plus : GitBranch;
  const option = (
    <button
      id={id}
      type="button"
      role="option"
      aria-selected={highlighted}
      tabIndex={-1}
      disabled={busy !== null}
      onMouseDown={(event) => event.preventDefault()}
      onPointerMove={onHover}
      onClick={() => onPick(entry)}
      className={optionClass(card, deletable, highlighted)}
    >
      <Icon
        className={`h-4 w-4 shrink-0 ${
          offMain ? "text-(--aw-branch-edge)" : "text-text-secondary"
        }`}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-body font-medium ${card ? "text-(--aw-branch-edge)" : "text-text-primary"}`}
          title={name}
        >
          {entry.kind === "create" ? `Create branch “${name}”` : name}
        </span>
        {entry.kind === "branch" && (
          <span className="block truncate text-xs text-text-secondary">
            {branchDetails(entry.branch, status, query, remoteHeading)}
          </span>
        )}
      </span>
      <RowState busy={busy === name} open={open} />
    </button>
  );
  if (card) return <div role="presentation">{option}</div>;
  return (
    <div role="presentation" className="relative">
      {option}
      {deletable && highlighted && (
        <IconButton
          size="sm"
          aria-label={`Delete branch ${name}`}
          tooltip="Delete branch"
          disabled={busy !== null || acting}
          className="absolute top-1/2 right-1 -translate-y-1/2"
          onClick={() => onDelete(name)}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}

function RowState({
  busy,
  open,
}: {
  readonly busy: boolean;
  readonly open: boolean;
}) {
  if (busy) return <Spinner size="sm" />;
  return (
    open && (
      <span className="shrink-0 text-xs text-text-secondary">Current</span>
    )
  );
}
