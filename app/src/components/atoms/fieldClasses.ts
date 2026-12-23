/**
 * The one look of a text field (DESIGN.md §5 Inputs): a recessed well with an
 * inset edge, 6px radius, ink text and muted placeholder. Input, TextArea and
 * Select share it so a form never mixes two field materials.
 */
const FIELD_SHAPE = [
  "w-full rounded-(--aw-radius-md) border-0",
  "text-text-primary placeholder:text-text-muted",
  "transition-[background-color,box-shadow,outline-color] duration-chrome-fast ease-chrome",
  // A disabled field still has to be read: dimming the whole control to 50%
  // took its value below the text floor (an agent's built-in Key was the worst
  // case). The secondary ink is the disabled tell, with the cursor.
  "disabled:cursor-not-allowed disabled:text-text-secondary",
].join(" ");

export const FIELD_CLASS = [
  FIELD_SHAPE,
  "bg-well shadow-inset",
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
].join(" ");

/**
 * A field that reads as plain text at rest (a title being renamed): the well
 * appears only under the pointer or with focus. Input's `variant="bare"`.
 *
 * No focus ring: the modal focuses this field as it opens, and a text input
 * matches `:focus-visible` even when the focus was programmatic, so the ring
 * said "press me" on a title nobody had chosen. The well that appears on focus
 * is its quiet focus cue; a keyboard user still sees the field light up.
 */
export const FIELD_BARE_CLASS = [
  FIELD_SHAPE,
  "bg-transparent",
  "hover:bg-well hover:shadow-inset",
  "focus-visible:bg-well focus-visible:shadow-inset",
  // `outline-hidden`, not nothing: without it the user agent draws its own
  // ring on a text input that matches :focus-visible, which a programmatic
  // focus does. It keeps a transparent outline for forced-colors.
  "focus-visible:outline-hidden",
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
