import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import { WorkspaceSwitcherWorkspaces } from "./WorkspaceSwitcherWorkspaces";
import type { Workspace } from "../../types/Workspace";

interface WorkspaceSwitcherColumnProps {
  /** With no branch column beside it. */
  readonly wide: boolean;
  readonly workspaces: readonly Workspace[];
  readonly statuses: ReadonlyMap<string, WorkspaceGitStatus>;
  readonly currentId: string | null;
  readonly selectedId: string | null;
  /** The branch field takes focus when the menu opens, so no row does. */
  readonly fieldTakesFocus: boolean;
  readonly onPreview: (workspaceId: string) => void;
  readonly onOpen: (workspace: Workspace) => void;
  readonly onEnterBranches: () => void;
}

/** The switcher's left column, under its heading. */
export function WorkspaceSwitcherColumn({
  wide,
  fieldTakesFocus,
  ...list
}: WorkspaceSwitcherColumnProps) {
  const { currentId, workspaces } = list;
  return (
    <div
      className={`flex min-h-0 flex-col ${
        wide ? "flex-1" : "w-58 max-w-[42%] shrink-0 border-r border-border"
      }`}
    >
      <h3 className="px-3 pt-2 text-2xs font-semibold text-text-secondary">
        Workspaces
      </h3>
      <WorkspaceSwitcherWorkspaces
        {...list}
        autoFocusId={
          fieldTakesFocus
            ? null
            : (currentId ?? workspaces[0]?.workspaceId ?? null)
        }
      />
    </div>
  );
}
