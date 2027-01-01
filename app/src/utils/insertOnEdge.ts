import { addEdge } from "@xyflow/react";
import { continuingOutput } from "@shared/analysis/workflow_graph_analyzer";
import { NODE_FALLBACK_HEIGHT, NODE_FALLBACK_WIDTH } from "@shared/layout/layoutGraph";
import { RANK_GAP } from "@shared/layout/strip";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { StepBox } from "../types/StepBox";
import { GROUP_PAD, sortFramesFirst } from "./canvasGroups";
import { fitFrame, freeSpot, levelBoxes, pushRight, shift } from "./stepPlacement";

const NOT_ON_A_LINE = new Set(["start", "end", "note", "group"]);

/** Whether a step of this type has one way in and one way out. */
export function canStandOnLine(type: string): boolean {
  return !NOT_ON_A_LINE.has(type);
}

/**
 * The one line of a workflow that has no step yet, Start to End: where a step
 * added without naming a place goes.
 */
export function onlyLine(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): string | null {
  const steps = nodes.filter((node) => node.type !== "note" && node.type !== "group");
  const [edge] = edges;
  const typeOf = (id: string) => steps.find((node) => node.id === id)?.type;
  const isNew = steps.length === 2 && edges.length === 1;
  return isNew && typeOf(edge!.source) === "start" && typeOf(edge!.target) === "end" ? edge!.id : null;
}

const SIZE = { width: NODE_FALLBACK_WIDTH, height: NODE_FALLBACK_HEIGHT };

/**
 * The top that puts the new step's middle at the mean of the ends' middles, so
 * the line stays straight. A closed step is lower than the room kept for it, so
 * it is centred as high as its neighbours are, not as the room is.
 */
function levelWith(...ends: StepBox[]): number {
  const height = Math.min(SIZE.height, ...ends.map((end) => end.height));
  return ends.reduce((sum, end) => sum + end.y + end.height / 2, 0) / ends.length - height / 2;
}

/**
 * Where the new step goes between the boxes `from` and `to`, and what has to
 * move right for it. One of the two can be missing: that end is in another frame.
 */
function gapBetween(boxes: readonly StepBox[], from: StepBox | undefined, to: StepBox | undefined) {
  const need = SIZE.width + 2 * RANK_GAP;
  if (!from) {
    const by = SIZE.width + RANK_GAP;
    return { x: to!.x, y: levelWith(to!), moved: pushRight(boxes, to!.id, by), by };
  }
  const right = from.x + from.width;
  if (!to || to.x < right) {
    return { x: right + RANK_GAP, y: levelWith(from), moved: new Set<string>(), by: 0 };
  }
  const by = Math.max(0, need - (to.x - right));
  return {
    x: right + (to.x + by - right - SIZE.width) / 2,
    y: levelWith(from, to),
    moved: by > 0 ? pushRight(boxes, to.id, by) : new Set<string>(),
    by,
  };
}

/** The id `onConnect` would give this connection. */
function connected(connection: Omit<CanvasEdge, "id">, byHand: boolean): CanvasEdge {
  const { source, target, sourceHandle, targetHandle } = connection;
  if (byHand && sourceHandle) {
    return { ...connection, id: `reactflow__edge-${source}${sourceHandle}-${target}${targetHandle ?? ""}` };
  }
  return addEdge({ ...connection, sourceHandle: sourceHandle ?? null, targetHandle: targetHandle ?? null }, [] as CanvasEdge[])[0]!;
}

/**
 * The canvas with `node` standing on the line `edgeId`, connected and with room
 * for it, or `null` when the line is gone or the step cannot stand on one.
 */
export function insertOnEdge(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  edgeId: string,
  node: CanvasNode,
  layout: CanvasLayout | null,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } | null {
  const at = edges.findIndex((edge) => edge.id === edgeId);
  const edge = edges[at];
  const source = nodes.find((candidate) => candidate.id === edge?.source);
  const target = nodes.find((candidate) => candidate.id === edge?.target);
  if (!edge || !source || !target || !canStandOnLine(node.type ?? "")) return null;

  const shared = source.parentId === target.parentId ? source.parentId : undefined;
  const frameId = shared ?? (layout === "map" ? (source.parentId ?? target.parentId) : undefined);
  const boxes = levelBoxes(nodes, frameId);
  /** An end on this level, or the frame that stands for it. */
  const boxOf = (end: CanvasNode) =>
    boxes.find((box) => box.id === end.id) ??
    (frameId === undefined ? boxes.find((box) => box.id === end.parentId) : undefined);
  const gap = gapBetween(boxes, boxOf(source), boxOf(target));

  const inTheWay = boxes.map((box) => (gap.moved.has(box.id) ? { ...box, x: box.x + gap.by } : box));
  // A frame does not let a member stand above or left of itself.
  const least = frameId === undefined ? -Infinity : GROUP_PAD;
  const spot = freeSpot(inTheWay, { x: Math.max(least, gap.x), y: Math.max(least, gap.y), ...SIZE });
  const added: CanvasNode = {
    ...node,
    position: spot,
    selected: true,
    ...(frameId === undefined ? {} : { parentId: frameId, extent: "parent" as const }),
  };
  const others = shift(nodes, gap.moved, gap.by, 0).map((other) =>
    other.selected ? { ...other, selected: false } : other,
  );
  const placed = sortFramesFirst([...others, added]);

  const out = continuingOutput({ type: node.type, config: node.data.config });
  const into = connected(
    {
      source: edge.source,
      target: node.id,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: null,
      type: "custom",
      ...(edge.label === undefined ? {} : { label: edge.label }),
    },
    source.type === "assertion",
  );
  const onward = connected(
    {
      source: node.id,
      target: edge.target,
      sourceHandle: out ?? null,
      targetHandle: edge.targetHandle ?? null,
      type: "custom",
      ...(out === "pass" ? { label: "Pass" } : {}),
    },
    node.type === "assertion",
  );

  return {
    nodes: frameId === undefined ? placed : fitFrame(placed, frameId),
    // Both stand where the line stood: the order of branches is their number.
    edges: edges.toSpliced(at, 1, into, onward),
  };
}
