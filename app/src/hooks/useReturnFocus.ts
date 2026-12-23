import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import useOnboardingStore from "../stores/OnboardingStore";

/**
 * On a page returned to with `{ focusId }`, gives that control focus, once,
 * unless something else already has it. Call it from the component that renders
 * the control: one still missing after the onboarding state has loaded is gone,
 * and `fallbackId` takes the focus instead.
 */
export function useReturnFocus(fallbackId?: string): void {
  const focusId = (useLocation().state as { focusId?: unknown } | null)?.focusId;
  const loaded = useOnboardingStore((state) => state.onboarding !== null);
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current || typeof focusId !== "string") return;
    const target =
      document.getElementById(focusId) ?? (loaded && fallbackId !== undefined ? document.getElementById(fallbackId) : null);
    if (target === null) return;
    handled.current = true;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active !== target) return;
    target.focus({ preventScroll: true });
    // "nearest" leaves a control that is already in view where it is.
    target.scrollIntoView?.({ block: "nearest" });
  }, [focusId, loaded, fallbackId]);
}
