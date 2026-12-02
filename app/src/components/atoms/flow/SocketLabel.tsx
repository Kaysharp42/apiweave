import type { SocketLabelProps } from "../../../types/SocketLabelProps";

/**
 * The name of a connection socket, shown on node hover or socket focus.
 *
 * Rendered as a child of the `Handle` element: children do not change
 * `offsetWidth`, which is what ReactFlow measures to attach an edge, so the
 * label cannot move the attachment point. The reveal rule lives next to the
 * handle rules in `index.css`.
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

export function SocketLabel({ children, tone = "neutral" }: SocketLabelProps) {
  return (
    <span
      className={[
        "aw-socket-label pointer-events-none absolute right-full top-1/2 mr-1.5 -translate-y-1/2 whitespace-nowrap rounded-node-chip bg-key px-1.5 py-0.5 text-2xs font-medium leading-none opacity-0 shadow-key",
        "transition-opacity duration-aw-fast ease-aw-standard motion-reduce:transition-none",
        TONE_CLASS[tone],
      ].join(" ")}
    >
      {children}
    </span>
  );
}
