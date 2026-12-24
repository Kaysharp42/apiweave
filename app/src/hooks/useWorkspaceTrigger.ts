import { useWorkspace } from "../contexts/WorkspaceContext";
import useWorkspaceSwitcherStore from "../stores/WorkspaceSwitcherStore";
import { workspaceSource } from "../utils/workspaceSource";
import type { WorkspaceTrigger } from "../types";

/** What a switcher button says, the sidebar's and the rail's alike. */
export function useWorkspaceTrigger(): WorkspaceTrigger {
  const { currentWorkspace } = useWorkspace();
  const status = useWorkspaceSwitcherStore((state) =>
    currentWorkspace === null
      ? undefined
      : state.statuses.get(currentWorkspace.workspaceId),
  );
  const isOpen = useWorkspaceSwitcherStore(
    (state) => state.view.kind === "menu",
  );
  const toggle = useWorkspaceSwitcherStore((state) => state.toggleMenu);

  const name = currentWorkspace?.name ?? "Personal";
  const source =
    currentWorkspace === null
      ? "Personal workspace"
      : workspaceSource(currentWorkspace);
  const branch = status?.tracked === true ? status.branch : null;

  return {
    workspace: currentWorkspace,
    name,
    source,
    branch,
    offMain: branch !== null && branch !== status?.baseBranch,
    label: `Switch workspace: ${name}, ${branch === null ? source : `${branch} branch`}`,
    isOpen,
    toggle,
  };
}
