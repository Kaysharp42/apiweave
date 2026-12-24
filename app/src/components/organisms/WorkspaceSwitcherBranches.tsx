import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type Ref,
} from "react";
import {
  ArrowDownToLine,
  GitBranch,
  GitMerge,
  GitPullRequest,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Button } from "../atoms/Button";
import { IconButton } from "../atoms/IconButton";
import { Input } from "../atoms/Input";
import { Spinner } from "../atoms/Spinner";
import { Notice } from "../molecules/Notice";
import { formatRunRelativeTime } from "../../utils/formatRunTime";
import { remoteHost } from "../../utils/gitErrorMessages";
import { branchEntryKey } from "../../utils/branchEntries";
import type { BranchActionKind, BranchEntry } from "../../types";

interface WorkspaceSwitcherBranchesProps {
  readonly workspaceName: string;
  readonly status: WorkspaceGitStatus;
  readonly entries: readonly BranchEntry[];
  /** The list has not been read yet. */
  readonly loading: boolean;
  readonly query: string;
  /** Position of the highlighted row. */
  readonly highlight: number;
  /** The branch being opened; nothing else can be picked meanwhile. */
  readonly busy: string | null;
  readonly error: string | null;
  readonly inputRef: Ref<HTMLInputElement>;
  readonly onQuery: (query: string) => void;
  readonly onHighlight: (key: string) => void;
  /** A merge, update or pull request is under way. */
  readonly acting: boolean;
  readonly onPick: (entry: BranchEntry) => void;
  /** Open the review page, and run `kind` there. */
  readonly onReview: (kind?: BranchActionKind) => void;
  readonly onDelete: (branch: string) => void;
  /** Left arrow at the start of the field: back to the workspaces. */
  readonly onLeave: () => void;
}

function branchMeta(author: string, at: string): string {
  return [author, at === "" ? "" : formatRunRelativeTime(at)]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The switcher's right column: a field that filters or names a branch, and the
 * branches. Focus stays in the field; the arrows move the highlighted row and
 * Enter opens it.
 */
export function WorkspaceSwitcherBranches({
  workspaceName,
  status,
  entries,
  loading,
  query,
  highlight,
  busy,
  error,
  inputRef,
  onQuery,
  onHighlight,
  acting,
  onPick,
  onReview,
  onDelete,
  onLeave,
}: WorkspaceSwitcherBranchesProps) {
  const id = useId();
  const optionId = (index: number): string => `${id}-${index}`;
  const active = Math.min(highlight, entries.length - 1);
  const move = (index: number): void => {
    const entry = entries[index];
    if (entry !== undefined) onHighlight(branchEntryKey(entry));
  };

  useEffect(() => {
    document
      .getElementById(`${id}-${active}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [id, active]);

  // Enter pressed before the list was read is answered when it arrives, unless
  // something else was typed or another workspace shown meanwhile.
  const asked = `${status.workspaceId}\n${query}`;
  const waiting = useRef<string | null>(null);
  useEffect(() => {
    if (loading || waiting.current === null) return;
    const entry = entries[active];
    if (waiting.current === asked && entry !== undefined && busy === null)
      onPick(entry);
    waiting.current = null;
  });

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      move(Math.max(0, Math.min(active + step, entries.length - 1)));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries[active];
      if (loading) waiting.current = asked;
      else if (entry !== undefined && busy === null) onPick(entry);
    } else if (
      event.key === "ArrowLeft" &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0
    ) {
      event.preventDefault();
      onLeave();
    }
  };

  const remoteHeading = `On ${remoteHost(status.remoteUrl) ?? "the remote"}`;

  // Entries keep the order `branchEntries` gave them, so an index is also the arrow keys' position.
  const row = (entry: BranchEntry, index: number) => {
    const name = entry.kind === "branch" ? entry.branch.name : entry.name;
    const open = entry.kind === "branch" && name === status.branch;
    const card = open && status.branch !== status.baseBranch;
    const highlighted = index === active;
    const Icon = entry.kind === "create" ? Plus : GitBranch;
    const merged = entry.kind === "branch" && entry.branch.merged === true;
    const deletable =
      entry.kind === "branch" && !open && name !== status.baseBranch;
    const option = (
      <button
        id={optionId(index)}
        type="button"
        role="option"
        aria-selected={highlighted}
        tabIndex={-1}
        disabled={busy !== null}
        onMouseDown={(event) => event.preventDefault()}
        onPointerMove={() => move(index)}
        onClick={() => onPick(entry)}
        className={[
          "flex w-full cursor-pointer items-center gap-2.5 rounded-(--aw-radius-md) px-2 text-left disabled:cursor-wait",
          card ? "py-2.5" : "py-1.5",
          deletable ? "pr-9" : "",
          highlighted && !card ? "bg-surface-hover" : "",
          highlighted && card
            ? "ring-1 ring-inset ring-(--aw-branch-edge)/50"
            : "",
        ].join(" ")}
      >
        <Icon
          className={`h-4 w-4 shrink-0 ${
            entry.kind === "branch" && name !== status.baseBranch
              ? "text-(--aw-branch-edge)"
              : "text-text-secondary"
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
              {/* An exact match leads the list, above the group that says where it is. */}
              {!entry.branch.local && name === query.trim() && !open
                ? `${remoteHeading} · `
                : ""}
              {merged && !card ? `On ${status.baseBranch} · ` : ""}
              {branchMeta(entry.branch.lastAuthor, entry.branch.lastCommitAt)}
            </span>
          )}
        </span>
        {busy === name ? (
          <Spinner size="sm" />
        ) : (
          open && (
            <span className="shrink-0 text-xs text-text-secondary">Current</span>
          )
        )}
      </button>
    );
    if (card) return <div key={branchEntryKey(entry)} role="presentation">{option}</div>;
    return (
      <div key={branchEntryKey(entry)} role="presentation" className="relative">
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
  };

  /** The open branch's actions: under its row, and outside any listbox. */
  const openActions = (name: string, merged: boolean) => {
    const disabled = busy !== null || acting;
    return (
      <>
        {merged && (
          <p className="px-2 pb-1.5 text-xs text-text-secondary">
            This branch&apos;s work is already on {status.baseBranch}.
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
              onClick={() => onDelete(name)}
            >
              Delete branch
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="xs"
                icon={<ArrowDownToLine className="h-3.5 w-3.5" aria-hidden="true" />}
                disabled={disabled}
                onClick={() => onReview("update")}
              >
                Update from {status.baseBranch}
              </Button>
              {status.remoteUrl !== null && (
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<GitPullRequest className="h-3.5 w-3.5" aria-hidden="true" />}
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
  };

  const isRemote = (entry: BranchEntry): boolean =>
    entry.kind === "branch" &&
    !entry.branch.local &&
    entry.branch.name !== query.trim() &&
    entry.branch.name !== status.branch &&
    entry.branch.name !== status.baseBranch;
  const firstRemote = entries.findIndex(isRemote);
  const remoteEnd = firstRemote + entries.filter(isRemote).length;
  const rows = entries.map(row);

  // The open branch off the main one is a listbox of its own, so that its buttons can follow it.
  const cardAt = entries.findIndex(
    (entry) =>
      entry.kind === "branch" &&
      entry.branch.name === status.branch &&
      status.branch !== status.baseBranch,
  );
  const card = entries[cardAt];
  const listId = `${id}-list`;
  const controls =
    cardAt < 0
      ? listId
      : [cardAt > 0 ? `${id}-before` : null, `${id}-open`, listId]
          .filter(Boolean)
          .join(" ");

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <h3 className="truncate px-3 pb-1.5 pt-2 text-2xs font-semibold text-text-secondary">
        Branches of {workspaceName}
      </h3>
      <div className="relative px-2 pb-1.5">
        <Search
          className="pointer-events-none absolute left-4.5 top-2 h-3.5 w-3.5 text-text-muted"
          aria-hidden="true"
        />
        <Input
          ref={inputRef}
          data-autofocus
          role="combobox"
          aria-label="Find or create a branch"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={controls}
          aria-activedescendant={active < 0 ? undefined : optionId(active)}
          placeholder="Find or create a branch…"
          autoComplete="off"
          spellCheck={false}
          className="w-full pl-8!"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={handleKeyDown}
        />
      </div>
      {error !== null && (
        <div className="px-2 pb-1.5">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {card?.kind === "branch" && (
          <>
            {cardAt > 0 && (
              <div
                id={`${id}-before`}
                role="listbox"
                aria-label="Exact match"
              >
                {rows.slice(0, cardAt)}
              </div>
            )}
            <div className="mb-1 rounded-(--aw-radius-md) bg-(--aw-branch-edge)/12">
              <div id={`${id}-open`} role="listbox" aria-label="Open branch">
                {rows[cardAt]}
              </div>
              {openActions(
                card.branch.name,
                // Edits not yet committed are not on the main branch.
                card.branch.merged === true && !status.uncommitted,
              )}
            </div>
          </>
        )}
        <div
          id={listId}
          role="listbox"
          aria-label={`Branches of ${workspaceName}`}
        >
          {firstRemote < 0 ? (
            rows.slice(cardAt + 1)
          ) : (
            <>
              {rows.slice(cardAt + 1, firstRemote)}
              <div role="group" aria-label={remoteHeading}>
                <div
                  aria-hidden="true"
                  className="px-2 pb-1 pt-2 text-2xs font-semibold text-text-secondary"
                >
                  {remoteHeading}
                </div>
                {rows.slice(firstRemote, remoteEnd)}
              </div>
              {rows.slice(remoteEnd)}
            </>
          )}
        </div>
        {loading && (
          <p className="flex items-center gap-2 px-2 py-2 text-xs text-text-secondary">
            <Spinner size="sm" />
            Reading the branches…
          </p>
        )}
      </div>
    </div>
  );
}
