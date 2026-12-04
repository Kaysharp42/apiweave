import { useEffect, useRef } from "react";

/**
 * Headless UI restores focus when a dialog's leave transition ends
 * (`duration-chrome-fast`, 120ms). A nested dialog's parent focus trap can
 * re-run its own `initialFocus` in the same window and steal the focus back,
 * so the shared modal restores after that transition instead.
 */
const FOCUS_RETURN_DELAY_MS = 200;

/**
 * Returns focus to the element that was focused when the dialog opened, once
 * it has closed.
 *
 * The element is captured during the render that flips `isOpen` on, before
 * any child layout effect (Headless UI's focus trap) can move focus.
 * `document.activeElement` is the trigger.
 */
export function useModalFocusRestore(isOpen: boolean): void {
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  // Starts false so a dialog whose component mounts already open still
  // captures its trigger on the first render.
  const wasOpenRef = useRef(false);
  if (isOpen !== wasOpenRef.current) {
    wasOpenRef.current = isOpen;
    if (isOpen) {
      const active = document.activeElement;
      restoreFocusRef.current =
        active instanceof HTMLElement && active !== document.body ? active : null;
    }
  }

  useEffect(() => {
    if (isOpen) return;
    const target = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (!target || !target.isConnected) return;
    const timer = window.setTimeout(() => {
      if (target.isConnected) target.focus({ preventScroll: true });
    }, FOCUS_RETURN_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen]);
}
