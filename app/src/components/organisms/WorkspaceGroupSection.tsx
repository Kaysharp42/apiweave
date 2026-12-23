import type { ReactNode } from "react";
import { Layers } from "lucide-react";
import { Card } from "../molecules/Card";
import { EmptyState } from "../molecules/EmptyState";

interface WorkspaceGroupSectionProps {
  /** The workspace this group renders — also the stable key. */
  readonly workspaceId: string;
  readonly name: string;
  /** The workspace the user is currently in is the only fully editable one. */
  readonly isActive: boolean;
  /** Right-aligned muted summary text, e.g. a row count. */
  readonly summaryEnd?: ReactNode;
  readonly children: ReactNode;
}

/**
 * The per-workspace card both workspace-settings pages render.
 *
 * One card per workspace, not a `<details>` group: the active workspace's card
 * opens because it is the one the user can act on, and every other workspace
 * stays collapsed so a long list of names cannot bury it.
 */
export function WorkspaceGroupSection({
  workspaceId,
  name,
  isActive,
  summaryEnd,
  children,
}: WorkspaceGroupSectionProps) {
  return (
    <Card
      key={workspaceId}
      title={name}
      description={
        <>
          {isActive ? "Active · editable here" : "Copy or move only"}
          {summaryEnd !== undefined && <> · {summaryEnd}</>}
        </>
      }
      collapsible
      defaultExpanded={isActive}
      flush
    >
      {children}
    </Card>
  );
}

/** One workspace's entry in {@link WorkspaceGroupList}. */
interface WorkspaceGroupEntry {
  readonly workspaceId: string;
  readonly name: string;
  /** Right-aligned muted summary text, e.g. a row count. */
  readonly summaryEnd?: ReactNode;
  /** What the group's collapsible body renders. */
  readonly content: ReactNode;
}

interface WorkspaceGroupListProps {
  readonly groups: readonly WorkspaceGroupEntry[];
  /** The workspace the user is currently in — the only one marked Active. */
  readonly activeWorkspaceId: string;
  /** The empty-state text, which names what belongs in a workspace. */
  readonly emptyDescription: string;
}

/**
 * The list every workspace-settings page renders: one collapsible card per
 * workspace, or the no-workspaces prompt when there is nothing to group yet.
 */
export function WorkspaceGroupList({
  groups,
  activeWorkspaceId,
  emptyDescription,
}: WorkspaceGroupListProps) {
  if (groups.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="h-8 w-8 text-text-muted" strokeWidth={1.5} />}
        title="No workspaces"
        description={emptyDescription}
      />
    );
  }

  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <WorkspaceGroupSection
          key={group.workspaceId}
          workspaceId={group.workspaceId}
          name={group.name}
          isActive={group.workspaceId === activeWorkspaceId}
          summaryEnd={group.summaryEnd}
        >
          {group.content}
        </WorkspaceGroupSection>
      ))}
    </div>
  );
}
