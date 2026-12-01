/**
 * The one look of a text field (DESIGN.md §5 Inputs): a recessed well with an
 * inset edge, 6px radius, ink text and muted placeholder. Input, TextArea and
 * Select share it so a form never mixes two field materials.
 */
const FIELD_SHAPE = [
  "w-full rounded-(--aw-radius-md) border-0",
  "text-text-primary placeholder:text-text-muted",
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
  "transition-[background-color,box-shadow,outline-color] duration-chrome-fast ease-chrome",
  "disabled:cursor-not-allowed disabled:opacity-50",
].join(" ");

export const FIELD_CLASS = `${FIELD_SHAPE} bg-well shadow-inset`;

/**
 * A field that reads as plain text at rest (a title being renamed): the well
 * appears only under the pointer or with focus. Input's `variant="bare"`.
 */
export const FIELD_BARE_CLASS = [
  FIELD_SHAPE,
  "bg-transparent",
  "hover:bg-well hover:shadow-inset",
  "focus-visible:bg-well focus-visible:shadow-inset",
].join(" ");

/**
 * An invalid field: the edge turns the error colour; the message sits below.
 *
 * An inset ring, not a `shadow-[…]`: `shadow-inset` is the well's edge and
 * both write `box-shadow`, so a second shadow utility loses to whichever one
 * the generated CSS emits last (`shadow-inset` does). The ring is composed
 * into the same `box-shadow` list as the well, so the field keeps its recess
 * and gains the error edge.
 */
export const FIELD_ERROR_CLASS = "inset-ring-1 inset-ring-status-error";

/** A field's label: 12px meta, secondary ink (DESIGN.md §3). */
export const FIELD_LABEL_CLASS =
  "block pb-1.5 text-xs font-medium text-text-secondary";

/** The line under a field: its hint, or its error. */
export const FIELD_HINT_CLASS = "block pt-1.5 text-xs text-text-secondary";
export const FIELD_ERROR_TEXT_CLASS = "block pt-1.5 text-xs text-status-error";
