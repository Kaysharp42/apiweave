import { useCallback, useEffect, useRef, type RefObject } from "react";

/** How long steps take to reach their new places: `--aw-dur-normal`. */
const GLIDE_MS = 260;

/**
 * Marks the canvas for the moment a layout is applied, so `index.css` can glide
 * the steps. The mark never outlives the glide: dragging must have no transition.
 *
 * Returns the glide's length, for the fit that runs alongside; 0 with reduced
 * motion, when nothing is marked.
 */
export function useLayoutGlide(
  rootRef: RefObject<HTMLElement | null>,
): () => number {
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return useCallback(() => {
    const root = rootRef.current;
    if (
      !root ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      return 0;
    }
    window.clearTimeout(timer.current);
    // Alternates, so a second layout during a glide restarts the edges' fade.
    root.dataset.gliding = root.dataset.gliding === "a" ? "b" : "a";
    timer.current = window.setTimeout(() => {
      delete root.dataset.gliding;
    }, GLIDE_MS);
    return GLIDE_MS;
  }, [rootRef]);
}
