import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCloseOnOutsideOrEscape } from "../../hooks/useCloseOnOutsideOrEscape";
import { nextMenuFocusIndex } from "../../utils/menuFocus";
import { Kbd } from "../atoms/Kbd";
import type { ContextMenuProps } from "../../types";

/** Gap kept between the menu and the viewport edge when it has to flip. */
const VIEWPORT_MARGIN = 8;

/**
 * A right-click menu anchored to the cursor.
 *
 * Portalled to `document.body` for the same reason the sidebar's Headless UI
 * menus pass `anchor`: the sidebar sits inside an Allotment pane, and a menu
 * rendered in the row's own subtree is clipped by that pane's `overflow-hidden`
 * long before it runs out of screen.
 *
 * A real `role="menu"` with roving focus, so the keyboard route is the same one
 * the mouse gets — arrows cycle, Home/End jump, Escape closes. Mount this only
 * while the menu is open; it takes focus on mount.
 */
export function ContextMenu({ x, y, label, items, onClose }: ContextMenuProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  /**
   * The element that opened the menu — the focused row for a keyboard open, or
   * whatever had focus when a pointer opened it. Captured before the menu takes
   * focus for itself, so closing can put it back. Only a still-connected
   * element is refocused: an item can delete its own row, and focus must never
   * be dropped to `<body>`.
   */
  const restoreTriggerFocus = (): void => {
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger !== null && trigger.isConnected) trigger.focus();
  };

  useLayoutEffect(() => {
    if (triggerRef.current !== null) return;
    triggerRef.current =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
  }, []);

  useCloseOnOutsideOrEscape(
    true,
    (reason) => {
      // An outside click dismisses only; it must not steal focus back from where
      // the pointer went.
      if (reason === "escape") restoreTriggerFocus();
      onClose();
    },
    containerRef,
  );

  // Measure once mounted, then pull the menu back inside the viewport. A row near
  // the bottom of a scrolled sidebar is the ordinary case, not the edge case, and
  // a menu whose items hang off-screen has items the user cannot reach at all.
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const left =
      x + width + VIEWPORT_MARGIN > window.innerWidth
        ? Math.max(VIEWPORT_MARGIN, x - width)
        : x;
    const top =
      y + height + VIEWPORT_MARGIN > window.innerHeight
        ? Math.max(VIEWPORT_MARGIN, y - height)
        : y;
    setPosition({ left, top });
  }, [x, y]);

  // Focus the first actionable item so the next keypress is an arrow, not a Tab
  // hunt. A fully disabled menu still takes focus, on the first row.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const firstEnabled = items.findIndex((item) => item.disabled !== true);
      itemRefs.current[Math.max(0, firstEnabled)]?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const handleItemKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      restoreTriggerFocus();
      onClose();
      return;
    }
    const actionable = items.flatMap((item, itemIndex) =>
      item.disabled === true ? [] : [itemIndex],
    );
    const current = Math.max(0, actionable.indexOf(index));
    const next = nextMenuFocusIndex(event.key, current, actionable.length);
    if (next === null) return;

    event.preventDefault();
    itemRefs.current[actionable[next] ?? 0]?.focus();
  };

  return createPortal(
    <div
      ref={containerRef}
      role="menu"
      aria-label={label}
      className="fixed z-50 min-w-50 max-w-80 overflow-hidden rounded-(--aw-radius-lg) bg-surface-float p-1 shadow-float"
      style={{ left: position.left, top: position.top }}
    >
      {items.map((item, index) => (
        <button
          key={item.key}
          ref={(element) => {
            itemRefs.current[index] = element;
          }}
          type="button"
          role="menuitem"
          disabled={item.disabled === true}
          aria-disabled={item.disabled === true ? true : undefined}
          onClick={() => {
            if (item.disabled === true) return;
            item.onSelect();
            // The row may have been the thing the item deleted; focus return
            // only happens while it is still on the page.
            restoreTriggerFocus();
            onClose();
          }}
          onKeyDown={(event) => handleItemKeyDown(event, index)}
          className={[
            "flex h-8 w-full items-center gap-2 rounded-(--aw-radius-md) px-2.5 text-left text-body",
            "cursor-pointer focus-visible:outline-hidden focus-visible:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50",
            item.separated === true
              ? "relative mt-2 before:absolute before:inset-x-0 before:-top-1 before:border-t before:border-border"
              : "",
            item.destructive === true
              ? "text-status-error hover:bg-status-error/10 focus-visible:bg-status-error/10"
              : "text-text-primary hover:bg-surface-hover",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <item.icon
            className={[
              "h-3.5 w-3.5 shrink-0",
              item.destructive === true ? "" : "text-text-secondary",
            ]
              .filter(Boolean)
              .join(" ")}
          />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.shortcut !== undefined && (
            <Kbd className="shrink-0 pl-3">{item.shortcut}</Kbd>
          )}
        </button>
      ))}
    </div>,
    document.body,
  );
}
