import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useHover,
  useInteractions,
  useRole,
} from "@floating-ui/react";
import { ControlButton } from "@xyflow/react";
import { Check, Wand2 } from "lucide-react";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import { CANVAS_LAYOUTS } from "../../constants/CanvasLayouts";

interface LayoutMenuProps {
  /** This workflow's layout; null when it was never arranged. */
  current: CanvasLayout | null;
  defaultLayout: CanvasLayout;
  onApply: (layout: CanvasLayout) => void;
  onChangeDefault: () => void;
}

const LAYOUTS = Object.keys(CANVAS_LAYOUTS) as CanvasLayout[];
const LONG_PRESS_MS = 500;

// The menu is a portal outside `.react-flow`, so it names the canvas's neutral
// focus colour itself: green on the canvas only ever means "passed".
const ITEM_CLASS = [
  "flex w-full items-center gap-2.5 rounded-(--aw-radius-md) px-2.5 text-left text-body text-text-primary",
  "hover:bg-surface-hover focus:bg-surface-hover",
  "focus-visible:outline-2 focus-visible:outline-(--aw-select) focus-visible:-outline-offset-2",
].join(" ");

/**
 * The canvas wand and its layout menu. A click arranges with the default; the
 * menu, opened by hover, Right arrow, right-click or a long press, offers every
 * layout and stays open so they can be compared.
 */
export function LayoutMenu({
  current,
  defaultLayout,
  onApply,
  onChangeDefault,
}: LayoutMenuProps) {
  const [open, setOpen] = useState(false);
  const wandRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Set only by the keyboard: opening by pointer leaves focus on the canvas.
  const focusOnMount = useRef(false);
  const pressTimer = useRef<number | undefined>(undefined);
  const longPressed = useRef(false);

  const changeOpen = (next: boolean): void => {
    if (!next) {
      focusOnMount.current = false;
      // Never leave focus on an item that is about to disappear.
      if (menuRef.current?.contains(document.activeElement)) {
        wandRef.current?.focus({ preventScroll: true });
      }
    }
    setOpen(next);
  };

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: changeOpen,
    placement: "right",
    whileElementsMounted: autoUpdate,
    middleware: [offset(8), flip(), shift({ padding: 8 })],
  });
  const { getReferenceProps, getFloatingProps } = useInteractions([
    useHover(context, {
      delay: { open: 120, close: 250 },
      handleClose: safePolygon(),
      mouseOnly: true,
      move: false,
    }),
    useDismiss(context),
    useRole(context, { role: "menu" }),
  ]);

  const cancelPress = (): void => window.clearTimeout(pressTimer.current);

  const openAndFocus = (): void => {
    const item = menuRef.current?.querySelector<HTMLElement>("[data-start]");
    if (item) item.focus({ preventScroll: true });
    else focusOnMount.current = true;
    setOpen(true);
  };

  const handleMenuKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
    ];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const moveTo: Partial<Record<string, number>> = {
      ArrowDown: (at + 1) % items.length,
      ArrowUp: (at - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    const next = moveTo[event.key];
    // The canvas must not act on keys meant for the menu.
    event.stopPropagation();
    if (next !== undefined) {
      event.preventDefault();
      items[next]?.focus();
    } else if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      changeOpen(false);
    } else if (event.key === "Tab") {
      // Focus goes back to the wand first, so Tab carries on from there.
      changeOpen(false);
    }
  };

  const label = `Auto-layout: ${CANVAS_LAYOUTS[defaultLayout].name}`;
  const startItem = current ?? defaultLayout;

  return (
    <>
      <ControlButton
        {...getReferenceProps({
          onClick: (event: MouseEvent) => {
            // The release that ends a long press is not a click. A keyboard
            // click (detail 0) has no press to end.
            if (longPressed.current && event.detail !== 0) return;
            onApply(defaultLayout);
          },
          onContextMenu: (event: MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            cancelPress();
            setOpen(true);
          },
          onPointerDown: (event) => {
            longPressed.current = false;
            if (event.button !== 0) return;
            pressTimer.current = window.setTimeout(() => {
              longPressed.current = true;
              setOpen(true);
            }, LONG_PRESS_MS);
          },
          onPointerUp: cancelPress,
          onPointerLeave: cancelPress,
          onPointerCancel: cancelPress,
          onKeyDown: (event) => {
            if (event.key !== "ArrowRight") return;
            event.preventDefault();
            event.stopPropagation();
            openAndFocus();
          },
        })}
        // React 19 passes `ref` through to the button; ControlButtonProps omits it.
        {...{
          ref: (element: HTMLButtonElement | null) => {
            wandRef.current = element;
            refs.setReference(element);
          },
        }}
        // A native tooltip would sit on top of the menu.
        title={open ? undefined : label}
        aria-label={label}
      >
        <Wand2 aria-hidden="true" />
      </ControlButton>

      {open && (
        <FloatingPortal>
          <div
            ref={(element) => {
              menuRef.current = element;
              refs.setFloating(element);
            }}
            style={floatingStyles}
            aria-label="Auto-layout"
            className="z-50 min-w-52 rounded-(--aw-radius-lg) bg-surface-float p-1 font-sans shadow-float focus:outline-hidden"
            {...getFloatingProps({
              onKeyDown: handleMenuKey,
              // React events cross portals: a double click must not reach the pane.
              onDoubleClick: (event) => event.stopPropagation(),
            })}
          >
            {LAYOUTS.map((layout) => {
              const { name, help, icon: Icon } = CANVAS_LAYOUTS[layout];
              return (
                <button
                  key={layout}
                  type="button"
                  role="menuitemradio"
                  aria-checked={layout === current}
                  tabIndex={-1}
                  data-start={layout === startItem ? "" : undefined}
                  ref={(element) => {
                    if (!element || !focusOnMount.current || layout !== startItem) return;
                    focusOnMount.current = false;
                    element.focus({ preventScroll: true });
                  }}
                  onClick={() => onApply(layout)}
                  className={`${ITEM_CLASS} py-1.5`}
                >
                  <Icon className="size-4 shrink-0 text-text-secondary" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      {name}
                      {layout === defaultLayout && (
                        <span className="rounded-(--aw-radius-sm) bg-well px-1 text-2xs text-text-secondary">
                          Default
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-text-secondary">{help}</span>
                  </span>
                  <Check
                    className={`size-4 shrink-0 ${layout === current ? "" : "invisible"}`}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
            <div role="separator" className="my-1 h-px bg-border" />
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                // Settings covers the canvas; the portal would stay on top of it.
                changeOpen(false);
                onChangeDefault();
              }}
              className={`${ITEM_CLASS} h-8`}
            >
              Change default…
            </button>
          </div>
        </FloatingPortal>
      )}
    </>
  );
}
