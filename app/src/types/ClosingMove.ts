import type { CameraFraming } from "./CameraFraming";
import type { CameraMotion } from "./CameraMotion";

/**
 * A closing move in flight: the state the camera was in when the run ended, when
 * it began, and the composition it is landing on.
 *
 * Held by the frame loop rather than by the physics, because a closing move is
 * the one camera motion with a deadline instead of a spring: it is interpolated
 * from `from` to `target` over a bounded time, so the run cannot leave the
 * camera drifting after it has finished.
 */
export interface ClosingMove {
  /** Wall-clock time the move began. */
  readonly startedAt: number;
  /** The camera's state at that instant, so the move starts where it was. */
  readonly from: CameraMotion;
  /** The composition the run ends on. */
  readonly target: CameraFraming;
}
