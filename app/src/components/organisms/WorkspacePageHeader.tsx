import type { ReactNode } from "react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { dragStyle } from "../../utils/windowDragStyles";

interface WorkspacePageHeaderProps {
  readonly icon: ReactNode;
  readonly title: string;
  /** Shown when no workspace is selected. */
  readonly fallbackSubtitle: string;
}

/** The title strip every workspace settings page opens with. */
export function WorkspacePageHeader({
  icon,
  title,
  fallbackSubtitle,
}: WorkspacePageHeaderProps) {
  const { currentWorkspace } = useWorkspace();
  return (
    <div
      style={dragStyle}
      className="aw-top-row aw-drag-row-6 flex items-center gap-3 py-6 pl-6 border-b border-border dark:border-border-dark bg-surface dark:bg-surface-dark"
    >
      {icon}
      <div>
        <h1 className="text-title font-bold font-display tracking-tight text-text-primary dark:text-text-primary-dark">
          {title}
        </h1>
        <p className="text-xs text-text-secondary dark:text-text-secondary-dark">
          {currentWorkspace?.name ?? fallbackSubtitle}
        </p>
      </div>
    </div>
  );
}
