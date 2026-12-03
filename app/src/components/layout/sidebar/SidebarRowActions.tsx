import type { SidebarRowActionsProps } from "../../../types";

/**
 * The gradient that fades a row's text out from under its action buttons while
 * the row is at rest.
 */
const IDLE_GRADIENT =
  "bg-linear-to-l from-surface-overlay from-70% to-transparent";

/**
 * The same fade for a selected row. The selected row is tinted with
 * `bg-primary/10` over the sidebar surface, and that tint is translucent — so a
 * grey `surface-overlay` fade paints a dull block across it instead of blending.
 * Fading the sidebar's own surface (`bg-surface`, see `Sidebar`) first, then
 * laying the row's tint over it, produces the opaque colour that tint
 * composites to, which is why this reads as a continuation of the row rather
 * than a plate on top of it. Any other surface step here shows as a plate.
 */
const ACTIVE_SURFACE_GRADIENT =
  "bg-linear-to-l from-surface from-70% to-transparent";

/** The row's own tint, laid over the surface fade so the two meet at the same colour. */
const ACTIVE_TINT_GRADIENT =
  "bg-linear-to-l from-primary/10 from-70% to-transparent";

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
 * - `group-hover`/`group-focus-within` make the inner group interactive at the
 *   exact moment the row reveals it. Focus is the keyboard's hover, so Tab still
 *   reveals and reaches the actions.
 */
export function SidebarRowActions({
  children,
  active = false,
}: SidebarRowActionsProps) {
  return (
    <div
      className={[
        "pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 rounded-(--aw-radius-md) pl-6",
        active ? ACTIVE_SURFACE_GRADIENT : IDLE_GRADIENT,
        "opacity-0 transition-opacity duration-150 motion-reduce:transition-none",
        "group-hover:opacity-100 group-focus-within:opacity-100",
      ].join(" ")}
    >
      {active && (
        <span
          aria-hidden="true"
          className={[
            "pointer-events-none absolute inset-0 rounded-(--aw-radius-md)",
            ACTIVE_TINT_GRADIENT,
          ].join(" ")}
        />
      )}
      <div className="pointer-events-none relative flex items-center gap-0.5 group-hover:pointer-events-auto group-focus-within:pointer-events-auto">
        {children}
      </div>
    </div>
  );
}
