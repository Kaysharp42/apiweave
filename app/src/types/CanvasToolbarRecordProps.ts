import type { RecordingPhase } from "./RecordingPhase";

/** The Record control in the canvas toolbar. */
export interface CanvasToolbarRecordProps {
  /** This workflow's view of the recording; `elsewhere` when another workflow is being recorded. */
  readonly state: RecordingPhase | "elsewhere";
  /** Stop has been pressed and the recording has not ended yet. */
  readonly stopping: boolean;
  readonly stepCount: number;
  /** How many nodes in this workflow still need review; omitted or 0 hides the summary suffix. */
  readonly needsReviewCount?: number;
  /** Frame the first node that needs review on the canvas. */
  readonly onReviewNeedsReview?: () => void;
  /** A run is in progress, or the canvas is still loading: nothing to record into yet. */
  readonly disabled: boolean;
  readonly onRecord: () => void;
  readonly onStop: () => void;
  readonly showLabel?: boolean;
}
