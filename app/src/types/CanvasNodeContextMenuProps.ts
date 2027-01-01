import type { CanvasNodeTemplate } from "./CanvasNodeTemplate";

export interface CanvasNodeContextMenuProps {
  readonly x: number;
  readonly y: number;
  /** Scopes the saved-preset section; empty string means "no workspace yet". */
  readonly workspaceId: string;
  /** Opened on a line: only steps that can stand on one are offered. */
  readonly onLine?: boolean;
  readonly onSelect: (template: CanvasNodeTemplate) => void;
  readonly onClose: () => void;
  /** Offered on a map only. */
  readonly onCloseChapters?: () => void;
}
