import type { SidebarRowActionsProps } from "../../../types";

/**
 * The gradient that fades a row's text out from under its action buttons while
 * the row is at rest. It fades from the sidebar's own surface, and the row's
 * hover wash (a translucent tint) is laid over it by `IDLE_TINT_GRADIENT`, so
 * the two composite to exactly the row's hovered colour. Fading an opaque
 * `surface-overlay` here instead would paint a grey plate across the wash.
 */
const IDLE_SURFACE_GRADIENT =
  "bg-linear-to-l from-surface from-70% to-transparent";

/** The row's hover wash, laid over the surface fade so the two meet. */
const IDLE_TINT_GRADIENT =
  "bg-linear-to-l from-surface-hover from-70% to-transparent";

/**
 * The same fade for a selected row. The selected row is an opaque lit plate
 * (`bg-surface-raised`), so fading from that same fill continues the plate
 * exactly and nothing needs to be layered over it.
 */
const ACTIVE_GRADIENT =
  "bg-linear-to-l from-surface-raised from-70% to-transparent";

/**
 * The hover/focus action strip that floats over the right end of a sidebar row.
 *
 * Pointer handling is deliberately split three ways:
 *
 * - the outer strip is always `pointer-events-none`, including its `pl-6`
 *   gradient padding, so an overlay that is about to appear never steals clicks
 *   from the row button underneath;
 * - the inner group is also `pointer-events-none` while hidden, so the buttons
 *   staying in the tab order do not become invisible click targets at opacity 0;
 * - `group-hover`/`group-has-[:focus-visible]` make the inner group interactive
 *   at the exact moment the row reveals it. Focus is the keyboard's hover, and
 *   `:focus-visible` keeps a mouse-clicked row plain once the pointer leaves;
 * - `menuOpen` pins it visible while the row's context menu is open, including
 *   a menu opened by mouse, because the menu lives in a portal and the row no
 *   longer contains the focused element.
 */
export function SidebarRowActions({
  children,
  active = false,
  menuOpen = false,
}: SidebarRowActionsProps) {
  return (
    <div
      className={[
        "pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 rounded-(--aw-radius-md) pl-6",
        active ? ACTIVE_GRADIENT : IDLE_SURFACE_GRADIENT,
        "transition-opacity duration-150 motion-reduce:transition-none",
        menuOpen
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100",
      ].join(" ")}
    >
      {!active && (
        <span
          aria-hidden="true"
          className={[
            "pointer-events-none absolute inset-0 rounded-(--aw-radius-md)",
            IDLE_TINT_GRADIENT,
          ].join(" ")}
        />
      )}
      <div
        className={[
          "relative flex items-center gap-0.5",
          menuOpen
            ? "pointer-events-auto"
            : "pointer-events-none group-hover:pointer-events-auto group-has-[:focus-visible]:pointer-events-auto",
        ].join(" ")}
      >
        {children}
      </div>
    </div>
  );
}
