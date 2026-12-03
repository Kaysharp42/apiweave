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

/** The row's icon: primary on the selected row, muted on every other. */
export function rowIconColor(isActive: boolean): string {
  return isActive ? "text-primary" : "text-text-muted";
}
