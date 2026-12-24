import type { Workspace } from "./Workspace";

export interface WorkspaceTrigger {
  readonly workspace: Workspace | null;
  readonly name: string;
  readonly source: string;
  /** The open branch; null while the workspace is not tracked. */
  readonly branch: string | null;
  /** The open branch is not the main one: the button is violet. */
  readonly offMain: boolean;
  /** The button's accessible name. */
  readonly label: string;
  readonly isOpen: boolean;
  readonly toggle: () => void;
}
