/** What a frame or a chapter card asks of the canvas, which owns the real nodes. */
export interface FrameActions {
  /** Open a folded chapter, or fold an open one. */
  readonly toggle: (frameId: string) => void;
  /** Open the chapter holding `stepId` and select the step. */
  readonly revealStep: (stepId: string) => void;
  /** Rename or retint a frame, which makes a found chapter the user's own. */
  readonly edit: (frameId: string, patch: { readonly label?: string; readonly color?: string }) => void;
  readonly ungroup: (frameId: string) => void;
}
