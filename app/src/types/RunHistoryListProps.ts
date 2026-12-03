import type { ReactNode } from "react";
import type { RunSummary } from "@shared/types/RunSummary";
import type { UseRunHistoryResult } from "./UseRunHistoryResult";

/** The run history list: paging, rows, states, and its delete confirmation. */
export interface RunHistoryListProps {
  readonly history: UseRunHistoryResult;
  /** The run to mark and scroll to (the one a Call workflow node jumped here for). */
  readonly markedRunId?: string;
  /** The badge on the marked run's row, e.g. "Linked run". */
  readonly markedLabel: string;
  readonly onSelectRun: (run: RunSummary) => void;
  readonly onShowTimeline?: (runId: string) => void;
  readonly onRerunFailed?: (runId: string) => void;
  /** A control on the count line's row, e.g. "Clear history". */
  readonly headerExtra?: ReactNode;
  /**
   * Whether the list pads its text rows horizontally. False in the side panel,
   * whose body already pads; true in the modal, which is edge to edge.
   */
  readonly padded?: boolean;
}
