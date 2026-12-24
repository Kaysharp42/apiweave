import { useEffect, useState } from "react";
import { Dialog, DialogPanel } from "@headlessui/react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useSwitcherBranches } from "../../hooks/useSwitcherBranches";
import { useHighlightedBranch } from "../../hooks/useHighlightedBranch";
import { git } from "../../utils/apiweaveClient";
import { workspaceSwitcherAnchor } from "../../utils/focusWorkspaceSwitcherTrigger";
import { useSwitcherOpener } from "../../hooks/useSwitcherOpener";
import { useSwitcherBranchCommands } from "../../hooks/useSwitcherBranchCommands";
import { useSwitcherFocus } from "../../hooks/useSwitcherFocus";
import { useSwitcherSelection } from "../../hooks/useSwitcherSelection";
import { matchShortcut } from "../../constants/keyboardShortcuts";
import { WorkspaceSwitcherBranches } from "./WorkspaceSwitcherBranches";
import { WorkspaceSwitcherColumn } from "./WorkspaceSwitcherColumn";
import { WorkspaceSwitcherFooter } from "./WorkspaceSwitcherFooter";
import { WorkspaceSwitcherSetup } from "./WorkspaceSwitcherSetup";

const WIDTH = 560;
/** With no branch column (the browser build). */
const NARROW_WIDTH = 280;
const HEIGHT = 440;
/** Below the button the menu shrinks this far; with less room it moves up over it. */
const MIN_HEIGHT = 320;
const MARGIN = 8;

/** Under the visible switcher button, held inside the window. */
function menuPosition(width: number) {
  // The menu's own dialog makes the button inert, so a resize still finds it.
  const rect = workspaceSwitcherAnchor()?.getBoundingClientRect();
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
  const { availableWorkspaces, currentWorkspace } = useWorkspace();
  const hasGit = git.isAvailable();
  const position = useMenuPosition(hasGit ? WIDTH : NARROW_WIDTH);

  // Personal first.
  const workspaces = [...availableWorkspaces].sort(
    (a, b) => Number(b.isPersonal) - Number(a.isPersonal),
  );
  const currentId = currentWorkspace?.workspaceId ?? null;

  const { previewId, setPreviewId, query, setQuery, selected, selectedId } =
    useSwitcherSelection(workspaces, currentId, hasGit);
  const opener = useSwitcherOpener(currentId);
  const { busy, error, switching, dismiss, open } = opener;

  const { statuses, status, feed, entries, acting, codeBranch } =
    useSwitcherBranches(selectedId, currentId, query);
  const tracked = status?.tracked === true;

  const highlight = useHighlightedBranch(entries, query);

  const { inputRef, columnsRef, rememberField, focusRow, enterBranches } =
    useSwitcherFocus(selectedId, tracked);
  const commands = useSwitcherBranchCommands(
    selected,
    status,
    opener,
  );

  const preview = (workspaceId: string): void => {
    if (workspaceId === previewId || switching.current) return;
    rememberField();
    setPreviewId(workspaceId);
    setQuery("");
    highlight.setHighlight(null);
    opener.clearError();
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
          <WorkspaceSwitcherColumn
            wide={!hasGit}
            workspaces={workspaces}
            statuses={statuses}
            currentId={currentId}
            selectedId={selectedId}
            fieldTakesFocus={tracked}
            onPreview={preview}
            onOpen={open}
            onEnterBranches={enterBranches}
          />

          {selected !== null &&
            (tracked ? (
              <WorkspaceSwitcherBranches
                workspaceName={selected.name}
                status={status}
                entries={entries}
                codeBranch={codeBranch}
                loading={feed.branches === null && feed.error === null}
                query={query}
                highlight={highlight}
                busy={busy}
                error={error ?? feed.error}
                inputRef={inputRef}
                onQuery={(next) => {
                  setQuery(next);
                  highlight.setHighlight(null);
                }}
                acting={acting}
                commands={commands}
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
