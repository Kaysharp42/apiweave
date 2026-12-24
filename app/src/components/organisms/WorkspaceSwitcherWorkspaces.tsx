import { useEffect, useRef, type KeyboardEvent } from "react";
import { GitBranch } from "lucide-react";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { Workspace } from "../../types/Workspace";
import { WorkspaceSourceIcon } from "../atoms/WorkspaceSourceIcon";
import { Tooltip } from "../atoms/Tooltip";
import { GitSyncKindIcon } from "../molecules/GitSyncKindIcon";
import { describeGitSync, GIT_SYNC_INTENT_TEXT } from "../../utils/gitSync";
import { workspaceSource } from "../../utils/workspaceSource";

/** Long enough that a pointer crossing rows on its way to the branches selects none of them. */
const HOVER_SELECT_DELAY_MS = 200;

interface WorkspaceSwitcherWorkspacesProps {
  readonly workspaces: readonly Workspace[];
  readonly statuses: ReadonlyMap<string, WorkspaceGitStatus>;
  readonly currentId: string | null;
  /** The workspace whose branches are shown beside the list; null with no branch column. */
  readonly selectedId: string | null;
  /** The row that takes focus when the menu opens; null when something else does. */
  readonly autoFocusId: string | null;
  readonly onPreview: (workspaceId: string) => void;
  readonly onOpen: (workspace: Workspace) => void;
  /** Right arrow: move into the branch column. */
  readonly onEnterBranches: () => void;
}

interface WorkspaceRowProps {
  readonly workspace: Workspace;
  readonly status: WorkspaceGitStatus | undefined;
  readonly current: boolean;
  readonly selected: boolean;
  readonly autoFocus: boolean;
  readonly buttonRef: (element: HTMLButtonElement | null) => void;
  readonly onClick: () => void;
  readonly onFocus: () => void;
  readonly onPointerEnter: () => void;
  readonly onPointerLeave: () => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}

/** One workspace: its name, where it comes from, its branch off the main one and its sync state. */
function WorkspaceRow({
  workspace,
  status,
  current,
  selected,
  autoFocus,
  buttonRef,
  ...handlers
}: WorkspaceRowProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      role="option"
      aria-selected={current}
      data-autofocus={autoFocus ? true : undefined}
      data-workspace-row={workspace.workspaceId}
      {...handlers}
      className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-text-primary transition-colors duration-chrome-fast motion-reduce:transition-none hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--aw-primary) ${
        selected ? "bg-surface-hover" : ""
      }`}
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-(--aw-radius-md) bg-border/30 ${
          current ? "text-primary" : "text-text-secondary"
        }`}
      >
        <WorkspaceSourceIcon workspace={workspace} className="h-4 w-4" />
      </span>
      <WorkspaceLines workspace={workspace} status={status} />
      <SyncMark status={status} />
      {current && (
        <span className="flex h-2 w-2 shrink-0 rounded-full bg-primary" />
      )}
    </button>
  );
}

function WorkspaceLines({
  workspace,
  status,
}: {
  readonly workspace: Workspace;
  readonly status: WorkspaceGitStatus | undefined;
}) {
  const offMain =
    status?.tracked === true && status.branch !== status.baseBranch;
  const source = workspaceSource(workspace, status?.remoteUrl);
  return (
    <span className="block min-w-0 flex-1">
      <span
        className="block truncate text-body font-medium"
        title={workspace.name}
      >
        {workspace.name}
      </span>
      <span
        className="block truncate text-xs text-text-secondary"
        title={source}
      >
        {source}
      </span>
      {offMain && (
        <span
          className="flex items-center gap-1 text-xs font-semibold text-(--aw-branch-edge)"
          title={status.branch}
        >
          <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{status.branch}</span>
        </span>
      )}
    </span>
  );
}

function SyncMark({
  status,
}: {
  readonly status: WorkspaceGitStatus | undefined;
}) {
  const indicator = status === undefined ? null : describeGitSync(status);
  if (indicator === null || indicator.icon === null) return null;
  return (
    <Tooltip content={indicator.label}>
      <span
        role="img"
        aria-label={indicator.label}
        className={`flex shrink-0 items-center ${GIT_SYNC_INTENT_TEXT[indicator.intent]}`}
      >
        <GitSyncKindIcon indicator={indicator} className="h-3.5 w-3.5" />
      </span>
    </Tooltip>
  );
}

/**
 * The switcher's left column. A click changes workspace; hovering or focusing
 * a row only shows its branches.
 */
export function WorkspaceSwitcherWorkspaces({
  workspaces,
  statuses,
  currentId,
  selectedId,
  autoFocusId,
  onPreview,
  onOpen,
  onEnterBranches,
}: WorkspaceSwitcherWorkspacesProps) {
  const rows = useRef<Array<HTMLButtonElement | null>>([]);
  const hover = useRef<number | undefined>(undefined);
  const cancelHover = (): void => window.clearTimeout(hover.current);
  useEffect(() => cancelHover, []);

  const handleKeyDown = (event: KeyboardEvent, index: number): void => {
    const next = { ArrowDown: index + 1, ArrowUp: index - 1 }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      rows.current[next]?.focus();
    } else if (event.key === "ArrowRight" && selectedId !== null) {
      event.preventDefault();
      onEnterBranches();
    }
  };

  return (
    <div
      className="min-h-0 flex-1 overflow-y-auto py-1"
      role="listbox"
      aria-label="Workspaces"
    >
      {workspaces.map((workspace, index) => (
        <WorkspaceRow
          key={workspace.workspaceId}
          workspace={workspace}
          status={statuses.get(workspace.workspaceId)}
          current={workspace.workspaceId === currentId}
          selected={workspace.workspaceId === selectedId}
          autoFocus={workspace.workspaceId === autoFocusId}
          buttonRef={(el) => {
            rows.current[index] = el;
          }}
          onClick={() => {
            cancelHover();
            onOpen(workspace);
          }}
          onFocus={() => onPreview(workspace.workspaceId)}
          onPointerEnter={() => {
            cancelHover();
            hover.current = window.setTimeout(
              () => onPreview(workspace.workspaceId),
              HOVER_SELECT_DELAY_MS,
            );
          }}
          onPointerLeave={cancelHover}
          onKeyDown={(event) => handleKeyDown(event, index)}
        />
      ))}

      {workspaces.length === 0 && (
        <div className="px-3 py-6 text-center text-xs text-text-secondary">
          No workspaces available
        </div>
      )}
    </div>
  );
}
