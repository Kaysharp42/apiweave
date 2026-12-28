import { useCallback, useEffect, useRef, useState } from "react";
import type { SidebarPeek } from "../types/SidebarPeek";

/** Long enough that a pointer crossing the rail on its way elsewhere opens nothing. */
const OPEN_DELAY_MS = 200;
/** Long enough to cut a corner or overshoot the edge without losing the list. */
const CLOSE_DELAY_MS = 250;

/** Whether something is open that belongs to the sidebar or covers it: a menu, a popover or a dialog. */
function hasOpenLayer(dock: HTMLElement | null): boolean {
  return (
    document.querySelector('[role="menu"], [aria-modal="true"]') !== null ||
    (dock?.querySelector("[data-open]") ?? null) !== null
  );
}

/**
 * Opens the rail while the pointer rests on it. Unlike the overlay it is not
 * modal: it takes no focus and dims nothing. It stays while a menu or dialog is
 * open, while a row is dragged and while its filter has focus, and otherwise
 * ends soon after the pointer leaves.
 */
export function useSidebarPeek(railed: boolean): SidebarPeek {
  const [opened, setOpened] = useState(false);
  const dockRef = useRef<HTMLElement | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const open = railed && opened;

  const onHoverEnd = useCallback(() => clearTimeout(openTimer.current), []);
  const onHoverStart = (): void => {
    onHoverEnd();
    if (!railed) return;
    openTimer.current = setTimeout(() => {
      if (!hasOpenLayer(dockRef.current)) setOpened(true);
    }, OPEN_DELAY_MS);
  };

  // Once the sidebar is expanded another way, nothing of the peek may be left
  // to reappear when it next becomes the rail.
  useEffect(() => {
    if (!railed) setOpened(false);
    return onHoverEnd;
  }, [railed, onHoverEnd]);

  useEffect(() => {
    if (!open) return;
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    const close = (): void => setOpened(false);
    const stay = (): void => {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    };
    const isInside = (event: Event): boolean =>
      event.target instanceof Node &&
      dockRef.current?.contains(event.target) === true;
    let dragging = false;
    const listening = new AbortController();

    const onMove = (event: PointerEvent): void => {
      // A native drag sends no pointer moves, so one says that it is over.
      if (event.type === "pointermove") dragging = false;
      const dock = dockRef.current;
      if (
        dragging ||
        isInside(event) ||
        event.buttons !== 0 ||
        hasOpenLayer(dock) ||
        dock?.querySelector("input:focus, textarea:focus")
      ) {
        stay();
      } else {
        closeTimer ??= setTimeout(close, CLOSE_DELAY_MS);
      }
    };
    const onDragEnd = (event: Event): void => {
      dragging = false;
      const { clientX, clientY } = event as DragEvent;
      const box = dockRef.current?.getBoundingClientRect();
      // A drag released outside the window is followed by no pointer move.
      if (box && (clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom)) {
        closeTimer ??= setTimeout(close, CLOSE_DELAY_MS);
      }
    };
    // A starting native drag sends `pointerleave` for the page with no button
    // down, which is not the pointer leaving.
    const onDragStart = (event: DragEvent): void => {
      if (!isInside(event)) return;
      dragging = true;
      stay();
      // On the row itself: a drop can take it out of the page before this fires.
      event.target?.addEventListener("dragend", onDragEnd, { once: true, signal: listening.signal });
    };
    const onDown = (event: PointerEvent): void => {
      if (!isInside(event) && !hasOpenLayer(dockRef.current)) close();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !hasOpenLayer(dockRef.current)) close();
    };

    // Captured, so a surface that stops an event cannot hold the sidebar open,
    // and Escape is judged before the menu it closes is gone.
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("dragstart", onDragStart, { capture: true, signal: listening.signal });
    // Leaving the window over its left edge moves over nothing else in the page.
    document.documentElement.addEventListener("pointerleave", onMove);
    return () => {
      stay();
      listening.abort();
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.documentElement.removeEventListener("pointerleave", onMove);
    };
  }, [open]);

  return { open, dockRef, onHoverStart, onHoverEnd };
}
