import type { RowReorder } from "../../../types";

/**
 * The class sets the two sidebar row types share, so a workflow listed under a
 * project and a project itself look the same in the same state.
 */

/**
 * The row's border and fill: selected, its right-click menu open, or at rest.
 *
 * A selected row wears the same "current location" plate as the sidebar nav's
 * active item (DESIGN.md §5, One Voice): an opaque raised surface with the lit
 * edge, never an accent wash. Its leading icon is the only accent it carries.
 *
 * Hover and an open menu are the nav's hover: the wash alone, no border. A
 * keyboard-focused row paints the same wash, because the action strip it
 * reveals is already on it; a plain row beside a lit strip reads as two rows.
 * Only (`:focus-visible`) keyboard focus lights it: after a mouse click the row
 * is plain again once the pointer leaves, which is the owner's decision for
 * L8. A hairline frame on a hovered row reads heavier than the selected plate's
 * lit edge, so the row under the pointer would look more selected than the
 * selected one.
 */
export function rowSurface(isActive: boolean, isMenuOpen: boolean): string {
  if (isActive) {
    return "border-transparent bg-surface-raised shadow-lit";
  }
  if (isMenuOpen) {
    return "border-transparent bg-surface-hover";
  }
  return "border-transparent hover:bg-surface-hover has-[:focus-visible]:bg-surface-hover";
}

/**
 * The row's keyboard focus ring. It is drawn on the plate rather than on the
 * row's button because the action strip is an absolutely positioned child of
 * the plate, painted after the button: a ring on the button's box is covered
 * by the strip at the right end. An outline on the plate is painted above its
 * own children, so the full ring stays visible on all four sides, with the
 * strip still blending into the plate underneath it. The `>` keeps a focused
 * action button from also ringing the whole row.
 *
 * The ring is inset into the plate's edge, as `ListRow`'s is: rows sit 2px
 * apart, and a project's nested list clips its overflow, so a ring outside the
 * plate would lie over the neighbouring row and lose its right and top edges
 * under a project.
 */
export const ROW_FOCUS_RING =
  "has-[>button:focus-visible]:outline-2 has-[>button:focus-visible]:outline-(--aw-primary) has-[>button:focus-visible]:-outline-offset-2";

/**
 * The row button's own focus style: no outline, because the plate draws the
 * ring. Without it the browser's default ring comes back on the button, under
 * the strip. The scroll margin covers the plate's padding and border, so
 * tabbing to a row at the list's edge scrolls the whole plate, ring included,
 * into view rather than only the button inside it.
 */
export const ROW_BUTTON_FOCUS = "focus-visible:outline-none scroll-my-2.5";

/**
 * The row while its list is reordered: the dragged one is dimmed, and the one
 * it would land beside carries a line on that side.
 */
export function rowDragState(reorder: RowReorder | undefined): string {
  if (reorder?.isDragged) return "opacity-50";
  if (reorder?.dropSide === "before") {
    return "before:absolute before:inset-x-1 before:top-0 before:h-0.5 before:rounded-full before:bg-primary";
  }
  if (reorder?.dropSide === "after") {
    return "after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary";
  }
  return "";
}

/** The row's icon: primary on the selected row, muted on every other. */
export function rowIconColor(isActive: boolean): string {
  return isActive ? "text-primary" : "text-text-muted";
}
