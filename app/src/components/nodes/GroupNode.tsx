import { memo } from "react";
import type { NodeProps } from "@xyflow/react";
import { GROUP_TINTS } from "../../constants/GroupTints";
import { NODE_KIND_NAMES } from "../../constants/NodeKinds";
import type { CanvasNode } from "../../types/CanvasNode";
import type { GroupTint } from "../../types/GroupTint";
import { ChapterFolded } from "./ChapterFolded";
import { OpenFrame } from "./OpenFrame";

/**
 * A stored name that is no longer a tint (renamed token, hand-edited file)
 * would leave `--aw-group-tint` undefined and collapse every color-mix that
 * draws the frame, so it falls back rather than rendering an invisible one.
 */
function frameTint(stored: unknown): GroupTint {
  return typeof stored === "string" && stored in GROUP_TINTS ? (stored as GroupTint) : "slate";
}

/**
 * A frame drawn behind its members. On the Map it is a card while folded.
 *
 * Everything about an open frame is arranged around one rule: **a click inside
 * it must reach the canvas.** `pointer-events: none` on the whole node (see
 * `index.css`) is what lets a box-selection start inside a frame instead of
 * grabbing it; the pill, the actions and the resize handles put pointer events
 * back for themselves. The pill is also the node's `dragHandle`, so the frame
 * moves only when its name is dragged.
 *
 * The label counter-scales through `--aw-group-label-boost`, written on the
 * canvas root by `onMove` — a CSS variable rather than a React subscription so
 * zooming a graph with a dozen frames re-renders nothing.
 */
function GroupNode({ id, data, selected = false }: NodeProps<CanvasNode>) {
  const tint = frameTint(data.config?.color);
  const label = typeof data.label === "string" ? data.label : NODE_KIND_NAMES.group;

  if (data.folded && data.chapter) {
    return <ChapterFolded id={id} name={label} tint={tint} chapter={data.chapter} selected={selected} />;
  }
  return (
    <OpenFrame id={id} label={label} tint={tint} selected={selected} onMap={data.folded !== undefined} />
  );
}

export default memo(GroupNode);
