import type { CameraFraming } from "./CameraFraming";

/** The view that holds a whole workflow, and whether a run can be watched from it. */
export interface RunFraming {
  readonly framing: CameraFraming;
  /** Names still read from there, so the camera has no reason to follow. */
  readonly still: boolean;
}
