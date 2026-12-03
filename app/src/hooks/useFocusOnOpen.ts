import { useEffect, type RefObject } from "react";

/**
 * Focuses `target` once each time `open` turns true, a frame after the render.
 *
 * Headless UI's `Dialog` runs its `initialFocus` only when its focus trap is
 * enabled, and the trap stays enabled for the whole leave transition. A
 * dialog reopened during that transition is therefore never re-focused: focus
 * stays wherever the closing click left it, possibly behind the dialog. A
 * dialog that keeps itself mounted on top of a nested one has the same
 * problem when the nested one closes. This hook gives the first focus back to
 * the dialog's own target on every opening.
 */
export function useFocusOnOpen(
  open: boolean,
  target: RefObject<HTMLElement | null> | undefined,
): void {
  useEffect(() => {
    if (!open || !target) return;
    const frame = requestAnimationFrame(() => {
      target.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, target]);
}
