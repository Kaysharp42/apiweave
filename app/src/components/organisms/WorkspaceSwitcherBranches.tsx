import { useEffect, useId, type KeyboardEvent, type Ref } from "react";
import { GitBranch, Plus, Search } from "lucide-react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { Input } from "../atoms/Input";
import { Spinner } from "../atoms/Spinner";
import { Notice } from "../molecules/Notice";
import { formatRunRelativeTime } from "../../utils/formatRunTime";
import { remoteHost } from "../../utils/gitErrorMessages";
import { branchEntryKey } from "../../utils/branchEntries";
import type { BranchEntry } from "../../types";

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
  readonly onPick: (entry: BranchEntry) => void;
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
  onPick,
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

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      move(Math.max(0, Math.min(active + step, entries.length - 1)));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries[active];
      if (entry !== undefined && busy === null) onPick(entry);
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
    return (
      <button
        key={branchEntryKey(entry)}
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
          card ? "mb-1 bg-(--aw-branch-edge)/12 py-2.5" : "py-1.5",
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
          aria-controls={`${id}-list`}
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
      <div
        id={`${id}-list`}
        role="listbox"
        aria-label={`Branches of ${workspaceName}`}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
      >
        {firstRemote < 0 ? (
          rows
        ) : (
          <>
            {rows.slice(0, firstRemote)}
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
