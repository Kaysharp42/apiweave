import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Dialog, DialogPanel } from "@headlessui/react";
import { GitBranch, Plus } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../../stores/WorkspaceSwitcherStore";
import useBranchActionStore from "../../stores/BranchActionStore";
import { useWorkspaceBranches } from "../../hooks/useWorkspaceBranches";
import { git } from "../../utils/apiweaveClient";
import { errorText } from "../../utils/gitRemote";
import { branchEntries, branchEntryKey } from "../../utils/branchEntries";
import { settleWorkspaceTabs } from "../../utils/confirmCloseWorkspaceTabs";
import {
  restoreSwitcherFocus,
  workspaceSwitcherTrigger,
} from "../../utils/focusWorkspaceSwitcherTrigger";
import { matchShortcut, shortcutLabel } from "../../constants/keyboardShortcuts";
import { Button } from "../atoms/Button";
import { Kbd } from "../atoms/Kbd";
import { WorkspaceSwitcherBranches } from "./WorkspaceSwitcherBranches";
import { WorkspaceSwitcherWorkspaces } from "./WorkspaceSwitcherWorkspaces";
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
  const statuses = useWorkspaceSwitcherStore((state) => state.statuses);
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
  // The highlighted row by name, so a refresh cannot move Enter to another one.
  const [highlight, setHighlight] = useState<string | null>(null);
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
  const acting = useBranchActionStore(
    (state) => selectedId !== null && state.running[selectedId] !== undefined,
  );
  const status = selectedId === null ? undefined : statuses.get(selectedId);
  const tracked = status?.tracked === true;
  const feed = useWorkspaceBranches(
    tracked ? selectedId : null,
    selectedId === currentId,
  );
  const entries =
    tracked && feed.branches !== null
      ? branchEntries(feed.branches, status, query)
      : [];

  const activeIndex = Math.max(
    0,
    entries.findIndex((entry) => branchEntryKey(entry) === highlight),
  );
  const activeEntry = entries[activeIndex];
  const activeKey =
    activeEntry === undefined ? null : branchEntryKey(activeEntry);
  const exact = entries[0]?.kind === "branch" &&
    entries[0].branch.name === query.trim();

  // A branch named exactly what is typed takes the highlight when it appears.
  useEffect(() => {
    if (exact) setHighlight(null);
  }, [exact]);
  useEffect(() => {
    if (activeKey !== null && activeKey !== highlight) setHighlight(activeKey);
  }, [activeKey, highlight]);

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
              <div className="flex min-h-0 flex-1 flex-col items-start gap-3 p-3">
                <p className="text-body text-text-secondary">
                  Turn on version history to use branches in {selected.name}.
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  data-branch-setup
                  onKeyDown={(event) => {
                    if (event.key === "ArrowLeft") focusRow();
                  }}
                  onClick={() => {
                    close();
                    navigate(
                      `/${currentOrg?.slug ?? "personal"}/${selected.slug}/settings/version-history`,
                    );
                  }}
                >
                  Version history
                </Button>
              </div>
            ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border p-2">
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              icon={<Plus className="h-4 w-4" aria-hidden="true" />}
              onClick={() => {
                close();
                onNewWorkspace();
              }}
            >
              New workspace
            </Button>
            {hasGit && (
              <Button
                variant="ghost"
                size="sm"
                icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}
                onClick={() => {
                  close();
                  onOpenFromGit();
                }}
              >
                Open from git…
              </Button>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Kbd>{shortcutLabel("switchBranch")}</Kbd>
            {selected !== null && tracked && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus className="h-4 w-4" aria-hidden="true" />}
                disabled={busy !== null}
                onClick={() =>
                  openNewBranch(selected.workspaceId, query.trim())
                }
              >
                New branch
              </Button>
            )}
          </div>
        </div>
      </DialogPanel>
    </Dialog>
  );
}
