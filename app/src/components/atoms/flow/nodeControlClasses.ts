/**
 * The node layer's form-control class strings, in one place.
 *
 * Every config control inside a node — the assertion form's selects, the HTTP
 * node's textareas, the merge strategy picker — wears the same corner radius,
 * the same focus ring, and the same `nodrag` guard that stops a drag on the
 * control from panning the canvas. N3 swept those strings across seven node
 * files by hand, which left the same 20-token class list repeated a dozen
 * times: a restyle now means finding every copy.
 *
 * These are plain strings rather than a component so a control can still take
 * whatever props it needs (`rows`, `type`, `multiple`) without the wrapper
 * having to forward them.
 */

/** Label above a control. Pair with `NODE_HINT_CLASS` for the parenthetical. */
export const NODE_LABEL_CLASS =
  "block pb-1 text-xs font-medium text-text-secondary";

/** The `(key=value)` aside inside a label. */
export const NODE_HINT_CLASS = "font-normal text-(--aw-node-text-muted)";

/** Validation message under a control. */
export const NODE_ERROR_CLASS = "block pt-1 text-xs text-status-error";

/**
 * Read-only code or a description preview: a well, not a bordered overlay box.
 */
export const NODE_PREVIEW_CLASS =
  "rounded-node-ctl bg-well shadow-inset px-2 py-1.5 font-mono text-xs text-text-secondary";

/**
 * Shared by every control; the per-control classes below extend it. Width is
 * deliberately absent — callers set it, and two Tailwind width utilities in one
 * class string do not resolve by source order. `border` is absent too: it is
 * shared by both colour sets, and a `border` here plus a `border-0` in a colour
 * set would resolve by stylesheet order, not class order.
 */
const NODE_CONTROL_BASE =
  "nodrag rounded-node-ctl focus-visible:outline-2 focus-visible:outline-offset-(--aw-focus-ring-offset)";

/** Resting colours: a recessed well, ink text, the accent-turned-selection ring. */
const NODE_CONTROL_RESTING =
  "bg-well shadow-inset text-text-primary placeholder:text-text-muted focus-visible:outline-(--aw-primary)";

/**
 * Invalid colours: the well gains an error edge and an error focus ring; the
 * text stays ink and the message under the field carries the error.
 */
const NODE_CONTROL_INVALID =
  "bg-well shadow-inset inset-ring-1 inset-ring-status-error text-text-primary focus-visible:outline-(--aw-status-error)";

export const NODE_SELECT_CLASS = `${NODE_CONTROL_BASE} w-full px-1.5 py-0.5 text-xs ${NODE_CONTROL_RESTING} cursor-pointer`;

/** Keep compact fields at node width; large scrolling editors use their own atom. */
export const NODE_TEXTAREA_CLASS = `${NODE_CONTROL_BASE} w-full px-1.5 py-1 text-xs font-mono resize-y ${NODE_CONTROL_RESTING}`;

/**
 * A text input, coloured by validity. `mono` is for values the user reads as
 * data — expected values, paths — rather than prose.
 */
export function nodeInputClass(
  options: { invalid?: boolean; mono?: boolean; width?: string } = {},
): string {
  return [
    NODE_CONTROL_BASE,
    options.width ?? "w-full",
    "px-1.5 py-0.5",
    "text-xs",
    options.mono ? "font-mono" : "",
    options.invalid ? NODE_CONTROL_INVALID : NODE_CONTROL_RESTING,
  ]
    .filter(Boolean)
    .join(" ");
}
