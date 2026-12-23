import type { ScopedEnvironment } from "./ScopedEnvironment";

export interface ScopedEnvironmentListProps {
  /** Environments to display — one workspace's group, already fetched. */
  environments: ScopedEnvironment[];
  /** Called when the user selects an environment. */
  onSelect: (env: ScopedEnvironment) => void;
  /** Fills the active workspace's empty state with "New environment". */
  onCreate?: () => void;
  /** Called when the user wants to edit an environment. */
  onEdit: (env: ScopedEnvironment) => void;
  /** Called when the user wants to delete an environment. */
  onDelete: (env: ScopedEnvironment) => void;
  /** Called when the user wants to make an environment the workspace default. */
  onSetDefault?: (env: ScopedEnvironment) => void;
  /** Called when the user wants to duplicate an environment. */
  onDuplicate?: (env: ScopedEnvironment) => void;
  /** Called when the user wants to move an environment to another workspace. */
  onMove?: (env: ScopedEnvironment) => void;
  /**
   * Hides Edit and Delete. Set for a workspace other than the active one: those
   * environments are listed so the user can see where they live and copy or move
   * them, not so they can be edited from outside the workspace that owns them.
   */
  readOnly?: boolean;
  /** The currently selected environment ID. */
  selectedId?: string | undefined;
}
