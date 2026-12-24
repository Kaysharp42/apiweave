import { ChevronDown, GitBranch } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { useWorkspaceTrigger } from "../../hooks/useWorkspaceTrigger";
import { WORKSPACE_SWITCHER_TRIGGER } from "../../utils/focusWorkspaceSwitcherTrigger";
import { WorkspaceSourceIcon } from "../atoms/WorkspaceSourceIcon";

/**
 * The button at the top of the sidebar panel, directly above the list the
 * workspace scopes, so it reads as the heading for everything below it. It
 * opens the switcher for workspace and branch. Off the main branch it is
 * violet, and that is the only sign of the branch in the app.
 */
export function OrgWorkspaceSwitcher() {
  const { isLoading, availableWorkspaces } = useWorkspace();
  const { workspace, name, source, branch, offMain, label, isOpen, toggle } =
    useWorkspaceTrigger();

  // Only before the first list: a later reload keeps the button, and its focus.
  if (isLoading && availableWorkspaces.length === 0) {
    return (
      <div className="flex w-full items-center gap-2 rounded-(--aw-radius-md) border border-border px-2 py-1.5">
        <div className="h-6 w-6 shrink-0 animate-pulse motion-reduce:animate-none rounded-(--aw-radius-md) bg-border/40" />
        <div className="h-3 w-24 animate-pulse motion-reduce:animate-none rounded-(--aw-radius-sm) bg-border/40" />
      </div>
    );
  }

  return (
    <button
      type="button"
      {...{ [WORKSPACE_SWITCHER_TRIGGER]: true }}
      onClick={toggle}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      className={[
        "group flex w-full cursor-pointer items-center gap-2 rounded-(--aw-radius-md) border px-2 py-1.5 text-left",
        "transition-colors duration-chrome-fast ease-chrome motion-reduce:transition-none",
        "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
        offMain ? "border-(--aw-branch-edge)/50" : "border-border",
        isOpen ? "bg-surface-overlay" : "bg-surface hover:bg-surface-overlay",
      ].join(" ")}
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-(--aw-radius-md) bg-border/30 text-primary">
        <WorkspaceSourceIcon workspace={workspace} className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium text-text-primary">
          {name}
        </span>{" "}
        {branch === null ? (
          <span className="block truncate text-2xs text-text-secondary">
            {source}
          </span>
        ) : (
          <span
            className={`flex items-center gap-1 text-2xs ${
              offMain
                ? "font-semibold text-(--aw-branch-edge)"
                : "text-text-secondary"
            }`}
          >
            <GitBranch className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{branch}</span>
          </span>
        )}
      </span>
      <ChevronDown
        className={`h-3.5 w-3.5 shrink-0 text-text-muted transition-transform duration-chrome-fast motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
        aria-hidden="true"
      />
    </button>
  );
}
