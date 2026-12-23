/**
 * The canvas's repair actions for the browser step currently open in the
 * editor. The canvas owns the node, its history and the browser replay, so the
 * panel asks through this instead of editing canvas state itself.
 */
export interface BrowserStepRepair {
  /** Whether a re-pick is offered for this step (false for a popup gap, or with no page opened before it). */
  readonly canRepick: boolean;
  /** Whether a re-record is offered for this step. */
  readonly canRerecord: boolean;
  /** Replay up to the step and let the user pick its element. */
  readonly repick: () => void;
  /** Replay up to the step and record the steps that replace it. */
  readonly rerecord: () => void;
  /** Delete the step through the canvas's node delete. */
  readonly deleteNode: () => void;
}
