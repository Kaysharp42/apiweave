import { NodeHandle } from "./NodeHandle";
import type { BaseNodeProps } from "../../../types/BaseNodeProps";
import type { StreamOutputHandleProps } from "../../../types";

/**
 * The second of a stream node's two outputs. `ready` is the node's main right
 * handle (see `handleRight` on the node), and `complete` sits just below it.
 * A stream node without both sockets cannot be wired: ReactFlow only offers a
 * connection from a handle that exists, and an edge carrying a handle the node
 * does not draw is invisible.
 *
 * The socket's name is the `NodeHandle` label, so both outputs are named the
 * same way and revealed by the same hover rule.
 */
export function StreamOutputHandle({ id, label, offsetY }: StreamOutputHandleProps) {
  return (
    <div className="absolute" style={{ top: "50%", right: 0, transform: `translateY(${offsetY}px)` }}>
      <NodeHandle type="source" position="right" id={id} label={label} style={{ position: "relative" }} />
    </div>
  );
}

/** A stream node's sockets: one input, then `ready` with `complete` just below it. */
export const STREAM_NODE_HANDLES: Pick<BaseNodeProps, "handleLeft" | "handleRight" | "extraHandles"> = {
  handleLeft: { type: "target" },
  handleRight: { type: "source", id: "ready", label: "ready", style: { top: "calc(50% - 10px)" } },
  extraHandles: <StreamOutputHandle id="complete" label="complete" offsetY={10} />,
};
