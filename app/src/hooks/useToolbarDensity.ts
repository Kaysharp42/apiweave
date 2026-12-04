import { useLayoutEffect, useRef, useState } from "react";
import { useElementWidth } from "./useElementWidth";
import { nextToolbarDensity } from "../components/organisms/canvasToolbarUtils";
import type { ToolbarDensity } from "../types";

/**
 * How much of the canvas toolbar fits: `trackRef` goes on the element spanning
 * the canvas, `barRef` on the content-sized bar inside it.
 */
export function useToolbarDensity() {
  // Measured on the track, not the bar: the bar is content-sized, so asking it
  // how wide it is only ever answers "as wide as I want to be".
  const [trackRef, availableWidth] = useElementWidth<HTMLDivElement>();
  const barRef = useRef<HTMLDivElement>(null);
  const [density, setDensity] = useState<ToolbarDensity>("labels");

  // Every width change re-opens the question at the top tier, so widening the
  // canvas gets the labels back instead of leaving the bar stuck in whatever
  // tier it last fell to.
  useLayoutEffect(() => {
    setDensity("labels");
  }, [availableWidth]);

  // ...and then step down until it actually fits. This asks the bar whether it
  // overflowed rather than comparing the track against a hard-coded "labels
  // need 860px", which is the bug: that constant went stale the first time a
  // button was added here, and the bar spilled past the canvas edge at a width
  // the threshold still called roomy. Resizing the window was the only thing
  // that made it re-measure.
  //
  // No dependency array on purpose — the bar's natural width also moves with
  // its content (an agent name, a "Running…" label), not just with the canvas.
  // It terminates because `nextToolbarDensity("compact")` is `"compact"`, and
  // React bails out of a re-render when the state does not change.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar === null) return;
    // +1: subpixel layout widths report a half-pixel overflow that is not one.
    if (bar.scrollWidth > bar.clientWidth + 1) {
      // A concrete next tier, not an updater: the effect already knows the tier
      // it measured, and an updater can be handed the state from before the
      // previous step (which left the bar stuck one tier short).
      setDensity(nextToolbarDensity(density));
    }
  });

  return { trackRef, barRef, density };
}
