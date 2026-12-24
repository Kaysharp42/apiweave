import { GitBranch } from "lucide-react";
import { useWorkspaceTrigger } from "../../hooks/useWorkspaceTrigger";
import { WORKSPACE_SWITCHER_TRIGGER } from "../../utils/focusWorkspaceSwitcherTrigger";
import { WorkspaceSourceIcon } from "../atoms/WorkspaceSourceIcon";
import { Tooltip } from "../atoms/Tooltip";

/** The workspace button in the collapsed sidebar: an icon, violet off the main branch. */
export function WorkspaceRailButton() {
  const { workspace, name, source, branch, offMain, label, isOpen, toggle } =
    useWorkspaceTrigger();

  return (
    <Tooltip
      content={`${name} · ${branch ?? source}`}
      placement="right"
      delay={0}
    >
      <button
        type="button"
        {...{ [WORKSPACE_SWITCHER_TRIGGER]: true }}
        onClick={toggle}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className={[
          "flex h-9 w-9 cursor-pointer items-center justify-center rounded-(--aw-radius-md) border",
          "transition-colors duration-chrome-fast ease-chrome motion-reduce:transition-none",
          "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
          offMain
            ? "border-(--aw-branch-edge)/50 text-(--aw-branch-edge)"
            : "border-border text-primary",
          isOpen ? "bg-surface-overlay" : "bg-surface hover:bg-surface-overlay",
        ].join(" ")}
      >
        {offMain ? (
          <GitBranch className="h-4 w-4" aria-hidden="true" />
        ) : (
          <WorkspaceSourceIcon workspace={workspace} className="h-4 w-4" />
        )}
      </button>
    </Tooltip>
  );
}
