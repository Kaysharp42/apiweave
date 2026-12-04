import { LocateFixed } from "lucide-react";
import { RunFollowPillHeight } from "../../constants/CanvasChrome";
import type { RunFollowPillProps } from "../../types";

/**
 * Shown while a run is still going but the user has moved the camera themselves.
 *
 * It exists because suspending on the first touch is only half of the contract:
 * taking the camera back has to be one click, or the choice to look at something
 * mid-run costs you the rest of the run. Deliberately an offer and not a
 * notification — nothing re-engages following except pressing this.
 */
export function RunFollowPill({ onResume }: RunFollowPillProps) {
  return (
    <button
      type="button"
      onClick={onResume}
      title="Follow the running workflow again"
      // The toaster's offset is derived from this height, so it is set here
      // rather than left to the padding and the line height.
      style={{ height: RunFollowPillHeight }}
      // Hover layers a tint over the opaque float (`bg-float-hover`), rather
      // than replacing it with the translucent `surface-hover`, which read as
      // no change in dark themes.
      className="flex items-center gap-1.5 rounded-(--aw-radius-lg) bg-surface-float px-2.5 text-body font-medium text-text-primary shadow-float transition-colors hover:bg-float-hover motion-reduce:transition-none"
    >
      <LocateFixed className="h-4 w-4 shrink-0 text-text-primary" />
      Resume follow
    </button>
  );
}
