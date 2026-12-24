import type { Ref } from "react";
import type { RunViewFacts } from "./RunViewFacts";
import type { UseRunHistoryResult } from "./UseRunHistoryResult";
import type { UseRunRecordResult } from "./UseRunRecordResult";

/** One run's view in the Runs tab: header, canvas note, timeline and its delete dialog. */
export interface RunViewProps {
  readonly runId: string;
  readonly workflowId: string | undefined;
  readonly facts: RunViewFacts;
  readonly record: UseRunRecordResult;
  readonly history: UseRunHistoryResult;
  readonly headingRef: Ref<HTMLHeadingElement>;
  /** Why the canvas and this view disagree about the run, if they do. */
  readonly notice: string | null;
  readonly onBack: () => void;
  readonly onRerunFailed: (runId: string, openRerun: boolean) => void;
  readonly onWatch: (runId: string) => void;
  readonly onConfirmDelete: () => Promise<void>;
}
