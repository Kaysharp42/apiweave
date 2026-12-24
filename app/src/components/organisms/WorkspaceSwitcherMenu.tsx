import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Dialog, DialogPanel } from "@headlessui/react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import useBranchActionStore from "../../stores/BranchActionStore";
import { useSwitcherBranches } from "../../hooks/useSwitcherBranches";
import { useHighlightedBranch } from "../../hooks/useHighlightedBranch";
import { git } from "../../utils/apiweaveClient";
import { errorText } from "../../utils/gitRemote";
import { settleWorkspaceTabs } from "../../utils/confirmCloseWorkspaceTabs";
import {
  restoreSwitcherFocus,
  workspaceSwitcherTrigger,
} from "../../utils/focusWorkspaceSwitcherTrigger";
import { matchShortcut } from "../../constants/keyboardShortcuts";
import { WorkspaceSwitcherBranches } from "./WorkspaceSwitcherBranches";
import { WorkspaceSwitcherWorkspaces } from "./WorkspaceSwitcherWorkspaces";
import { WorkspaceSwitcherFooter } from "./WorkspaceSwitcherFooter";
import { WorkspaceSwitcherSetup } from "./WorkspaceSwitcherSetup";
import type { BranchActionKind, BranchEntry, SettledEdits } from "../../types";
import type { Workspace } from "../../types/Workspace";

const WIDTH = 560;
/** With no branch column (the browser build). */
const NARROW_WIDTH = 280;
const HEIGHT = 440;
/** Below the button the menu shrinks this far; with less room it moves up over it. */
const MIN_HEIGHT = 320;
const MARGIN = 8;

/** Under the visible switcher button, held inside the window. */
function menuPosition(width: number) {
  const rect = workspaceSwitcherTrigger()?.getBoundingClientRect();
  const fittedWidth = Math.min(width, window.innerWidth - MARGIN * 2);
  const top = (rect?.bottom ?? MARGIN) + 4;
  const height = Math.min(
    HEIGHT,
    window.innerHeight - MARGIN * 2,
    Math.max(MIN_HEIGHT, window.innerHeight - top - MARGIN),
  );
  const within = (value: number, end: number) =>
    Math.max(MARGIN, Math.min(value, end - MARGIN));
  return {
    width: fittedWidth,
    height,
    left: within(rect?.left ?? MARGIN, window.innerWidth - fittedWidth),
    top: within(top, window.innerHeight - height),
  };
}

function useMenuPosition(width: number) {
  const [position, setPosition] = useState(() => menuPosition(width));
  useEffect(() => {
    const place = () => setPosition(menuPosition(width));
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [width]);
  return position;
}

interface WorkspaceSwitcherMenuProps {
  readonly onNewWorkspace: () => void;
  readonly onOpenFromGit: () => void;
}

/**
 * Workspaces on the left, the selected one's branches on the right. A dialog
 * with no backdrop, mounted once by the shell, so it opens the same way from
 * the sidebar, the rail, the shortcut, the palette and Settings.
 */
export function WorkspaceSwitcherMenu({
  onNewWorkspace,
  onOpenFromGit,
}: WorkspaceSwitcherMenuProps) {
  const { availableWorkspaces, currentWorkspace, currentOrg, switchTo } =
    useWorkspace();
  const close = useWorkspaceSwitcherStore((state) => state.close);
  const openNewBranch = useWorkspaceSwitcherStore(
    (state) => state.openNewBranch,
  );
  const navigate = useNavigate();
  const hasGit = git.isAvailable();
  const position = useMenuPosition(hasGit ? WIDTH : NARROW_WIDTH);

  // Personal first.
  const workspaces = [...availableWorkspaces].sort(
    (a, b) => Number(b.isPersonal) - Number(a.isPersonal),
  );
  const currentId = currentWorkspace?.workspaceId ?? null;

  const [previewId, setPreviewId] = useState(currentId);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const switching = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);

  const selected = hasGit
    ? (workspaces.find((ws) => ws.workspaceId === previewId) ??
      workspaces[0] ??
      null)
    : null;
  const selectedId = selected?.workspaceId ?? null;
  const { statuses, status, feed, entries, acting } = useSwitcherBranches(
    selectedId,
    currentId,
    query,
  );
  const tracked = status?.tracked === true;

  const { activeIndex, setHighlight } = useHighlightedBranch(entries, query);

  // Passing over a workspace with no branches takes the field away; give
  // focus back to it when it returns.
  const refocusField = useRef(false);
  useEffect(() => {
    if (!refocusField.current || inputRef.current === null) return;
    refocusField.current = false;
    inputRef.current.focus();
  }, [selectedId, tracked]);

  const dismiss = (): void => {
    if (switching.current) return;
    close();
    restoreSwitcherFocus();
  };

  const preview = (workspaceId: string): void => {
    if (workspaceId === previewId || switching.current) return;
    const focused = document.activeElement;
    if (focused === inputRef.current) refocusField.current = true;
    else if (focused !== document.body) refocusField.current = false;
    setPreviewId(workspaceId);
    setQuery("");
    setHighlight(null);
    setError(null);
  };

  const open = (workspace: Workspace): void => {
    if (switching.current) return;
    if (workspace.workspaceId !== currentId) switchTo(workspace.slug);
    dismiss();
  };

  /** Open the branch, then move to its workspace: one click from anywhere to anywhere. */
  const openBranch = async (
    workspace: Workspace,
    branch: string,
    openBranchName: string,
  ): Promise<void> => {
    if (switching.current) return;
    switching.current = true;
    setBusy(branch);
    setError(null);
    let switched = false;
    let edits: SettledEdits | null = null;
    try {
      if (branch === openBranchName) {
        switched = true;
      } else {
        edits = await settleWorkspaceTabs(workspace.workspaceId);
        if (edits !== null) {
          await git.switchBranch(workspace.workspaceId, branch);
          switched = true;
          await edits.discard();
        }
      }
    } catch (reason) {
      edits?.keep();
      setError(errorText(reason));
    } finally {
      switching.current = false;
      setBusy(null);
    }
    if (switched) open(workspace);
  };

  /** The review page of the selected workspace, which runs `kind` once it is ready. */
  const openReview = (kind?: BranchActionKind): void => {
    if (selected === null || switching.current) return;
    useBranchActionStore.setState({
      queued:
        kind === undefined ? null : { workspaceId: selected.workspaceId, kind },
    });
    open(selected);
    navigate(`/${currentOrg?.slug ?? "personal"}/${selected.slug}/review`);
  };

  const deleteBranch = (name: string): void => {
    if (selected === null || !tracked || switching.current) return;
    close();
    useBranchActionStore.setState({
      deleting: {
        workspaceId: selected.workspaceId,
        branch: name,
        baseBranch: status.baseBranch,
        isOpen: name === status.branch,
      },
    });
  };

  const pick = (entry: BranchEntry): void => {
    if (selected === null || !tracked) return;
    if (entry.kind === "create")
      openNewBranch(selected.workspaceId, entry.name);
    else void openBranch(selected, entry.branch.name, status.branch);
  };

  const focusRow = (): void =>
    columnsRef.current
      ?.querySelector<HTMLElement>(`[data-workspace-row="${selectedId}"]`)
      ?.focus();

  const enterBranches = (): void => {
    const target =
      inputRef.current ??
      columnsRef.current?.querySelector<HTMLElement>("[data-branch-setup]");
    target?.focus();
  };

  return (
    <Dialog
      open
      onClose={dismiss}
      aria-label="Switch workspace or branch"
      className="relative z-50"
    >
      <DialogPanel
        // The shell's shortcut stands down for any dialog, and never hears the
        // search field: the menu answers it here.
        onKeyDown={(event) => {
          if (matchShortcut(event.nativeEvent) !== "switchBranch") return;
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }}
        style={position}
        className="fixed flex flex-col overflow-hidden rounded-(--aw-radius-lg) bg-surface-float shadow-float"
      >
        <div ref={columnsRef} className="flex min-h-0 flex-1">
          <div
            className={`flex min-h-0 flex-col ${
              hasGit
                ? "w-58 max-w-[42%] shrink-0 border-r border-border"
                : "flex-1"
            }`}
          >
            <h3 className="px-3 pt-2 text-2xs font-semibold text-text-secondary">
              Workspaces
            </h3>
            <WorkspaceSwitcherWorkspaces
              workspaces={workspaces}
              statuses={statuses}
              currentId={currentId}
              selectedId={selectedId}
              autoFocusId={
                tracked
                  ? null
                  : (currentId ?? workspaces[0]?.workspaceId ?? null)
              }
              onPreview={preview}
              onOpen={open}
              onEnterBranches={enterBranches}
            />
          </div>

          {selected !== null &&
            (tracked ? (
              <WorkspaceSwitcherBranches
                workspaceName={selected.name}
                status={status}
                entries={entries}
                loading={feed.branches === null && feed.error === null}
                query={query}
                highlight={activeIndex}
                busy={busy}
                error={error ?? feed.error}
                inputRef={inputRef}
                onQuery={(next) => {
                  setQuery(next);
                  setHighlight(null);
                }}
                onHighlight={setHighlight}
                acting={acting}
                onPick={pick}
                onReview={openReview}
                onDelete={deleteBranch}
                onLeave={focusRow}
              />
            ) : (
              <WorkspaceSwitcherSetup workspace={selected} onLeave={focusRow} />
            ))}
        </div>

        <WorkspaceSwitcherFooter
          hasGit={hasGit}
          branchesOf={tracked ? selected : null}
          busy={busy !== null}
          query={query}
          onNewWorkspace={onNewWorkspace}
          onOpenFromGit={onOpenFromGit}
        />
      </DialogPanel>
    </Dialog>
  );
}
