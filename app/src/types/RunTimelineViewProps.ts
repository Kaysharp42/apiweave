import type { Run } from "@shared/types/Run";

/** The run timeline's body: figures, secrets, waterfall and the selected node. */
export interface RunTimelineViewProps {
  readonly run: Run | null;
  readonly loading: boolean;
  readonly error: string | null;
  /** Offered on a failed load; omitted where the caller has no retry. */
  readonly onRetry?: () => void;
  /**
   * Node id → node label, from the canvas. A run records only the node id, so
   * the name is looked up here; a missing label (a node deleted since the run)
   * falls back to the id.
   */
  readonly nodeLabels?: Readonly<Record<string, string>>;
  /** Node id → how long that step usually takes, shown quietly beside a passed step's own time. */
  readonly usualMs?: Readonly<Record<string, number>>;
  /** Called with the node id when a row becomes selected, never when it clears. */
  readonly onRowSelect?: (nodeId: string) => void;
  /**
   * Extra classes on the body's root. The modal leaves it unset and keeps the
   * body's `p-5`; the side panel passes `""`, because its scroll region pads.
   */
  readonly className?: string;
}
