import type { CanvasNodeTemplate } from "./CanvasNodeTemplate";

export interface CanvasNodeContextMenuProps {
  readonly x: number;
  readonly y: number;
  /** Scopes the saved-preset section; empty string means "no workspace yet". */
  readonly workspaceId: string;
  /**
   * Given when opened on a line: the y the menu ends at when it opens upwards,
   * so it never covers the key it came from. Only steps that can stand on a line
   * are then offered.
   */
  readonly above?: number;
  readonly onSelect: (template: CanvasNodeTemplate) => void;
  readonly onClose: () => void;
  /** Offered on a map only. */
  readonly onCloseChapters?: () => void;
}
