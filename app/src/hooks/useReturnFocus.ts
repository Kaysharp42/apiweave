import { useEffect } from "react";
import { useLocation } from "react-router";

/**
 * On a page returned to with `{ focusId }`, gives that control focus as soon as
 * it exists, which may be after the page's data has loaded. Once only, and not
 * at all if something else has taken focus in the meantime.
 */
export function useReturnFocus(): void {
  const focusId = (useLocation().state as { focusId?: unknown } | null)?.focusId;

  useEffect(() => {
    if (typeof focusId !== "string") return;
    const settle = (): boolean => {
      const target = document.getElementById(focusId);
      if (target === null) return false;
      const active = document.activeElement;
      if (active === null || active === document.body || active === target) {
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({ block: "nearest" });
      }
      return true;
    };
    if (settle()) return;
    const observer = new MutationObserver(() => {
      if (settle()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [focusId]);
}
