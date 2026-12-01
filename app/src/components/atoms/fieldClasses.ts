/**
 * The one look of a text field (DESIGN.md §5 Inputs): a recessed well with an
 * inset edge, 6px radius, ink text and muted placeholder. Input, TextArea and
 * Select share it so a form never mixes two field materials.
 */
export const FIELD_CLASS = [
  "w-full rounded-(--aw-radius-md) border-0 bg-well shadow-inset",
  "text-text-primary placeholder:text-text-muted",
  "focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)",
  "transition-[box-shadow,outline-color] duration-chrome-fast ease-chrome",
  "disabled:cursor-not-allowed disabled:opacity-50",
].join(" ");

/** An invalid field: the edge turns the error colour; the message sits below. */
export const FIELD_ERROR_CLASS = "shadow-[inset_0_0_0_1px_var(--aw-status-error)]";

/** A field's label: 12px meta, secondary ink (DESIGN.md §3). */
export const FIELD_LABEL_CLASS =
  "block pb-1.5 text-xs font-medium text-text-secondary";

/** The line under a field: its hint, or its error. */
export const FIELD_HINT_CLASS = "block pt-1.5 text-xs text-text-secondary";
export const FIELD_ERROR_TEXT_CLASS = "block pt-1.5 text-xs text-status-error";
