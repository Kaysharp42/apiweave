import type { SocketLabelProps } from "../../../types/SocketLabelProps";

/**
 * The name of a connection socket, shown on socket hover or socket focus.
 *
 * Rendered as a child of the `Handle` element: children do not change
 * `offsetWidth`, which is what ReactFlow measures to attach an edge, so the
 * label cannot move the attachment point. The reveal rule lives next to the
 * handle rules in `index.css`.
 *
 * The plate always opens **into** the node so it never spills off the canvas
 * edge: left of a right-edge socket, right of a left-edge one. `side` is the
 * handle's edge; the label is its mirror.
 *
 * It stays in the accessibility tree: ReactFlow handles are neither focusable
 * nor named, so this text is the only thing that tells a screen-reader user a
 * node has a "Pass" and a "Fail" output (the labels it replaces were exposed).
 */

const TONE_CLASS: Record<NonNullable<SocketLabelProps["tone"]>, string> = {
  neutral: "text-text-secondary",
  success: "text-status-success",
  error: "text-status-error",
};

/** Inward from the socket: a right-edge handle opens left, a left one right. */
const SIDE_CLASS: Record<NonNullable<SocketLabelProps["side"]>, string> = {
  right: "right-full mr-1.5",
  left: "left-full ml-1.5",
};

export function SocketLabel({
  children,
  tone = "neutral",
  side = "right",
}: SocketLabelProps) {
  return (
    <span
      className={[
        "aw-socket-label pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-node-chip bg-key px-1.5 py-0.5 text-2xs font-medium leading-none opacity-0 shadow-key",
        "transition-opacity duration-aw-fast ease-aw-standard motion-reduce:transition-none",
        SIDE_CLASS[side],
        TONE_CLASS[tone],
      ].join(" ")}
    >
      {children}
    </span>
  );
}
