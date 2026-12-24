import { Position } from "@xyflow/react";
import type { EdgeChange, NodeChange } from "@xyflow/react";
import { isFrameNode, NOTE_NODE_TYPE } from "@shared/graph/frames";
import {
  layoutGraph,
} from "@shared/layout/layoutGraph";
import { ROW_GAP } from "@shared/layout/wrapRows";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { chapterProgress } from "./chapterProgress";
import {
  absoluteNodePosition,
  nodesById,
  sizeWithFrames,
} from "./canvasGroups";

/*
 * The drawn version of a Map canvas. Only `<ReactFlow>` sees it: everything it
 * reports back goes through `toRealChanges`, so a position computed here is
 * never saved.
 */

export const CARD_WIDTH = 300;
export const CARD_HEIGHT = 132;
const NOTE_GAP = 24;

/** Marks the merged edges, which stand for no one real edge. */
const MAP_EDGE_PREFIX = "aw-map-edge:";

export function isMapEdgeId(id: string): boolean {
  return id.startsWith(MAP_EDGE_PREFIX);
}

/** A card's sockets, given to React Flow so it need not measure any in the DOM. */
const CARD_HANDLES: NonNullable<CanvasNode["handles"]> = [
  { type: "target", position: Position.Left, x: 0, y: CARD_HEIGHT / 2, width: 1, height: 1 },
  { type: "source", position: Position.Right, x: CARD_WIDTH, y: CARD_HEIGHT / 2, width: 1, height: 1 },
];

/** Node fields and `data` keys that only the drawn version may set. */
const DRAWN_FIELDS = ["position", "width", "height", "measured", "hidden", "draggable", "deletable", "handles"] as const;
const DRAWN_DATA = ["folded", "chapter"] as const;

// Keyed by the real object, so an edit to it drops what was drawn from it.
const drawnNodes = new WeakMap<CanvasNode, { key: string; node: CanvasNode }>();
const mergedEdges = new WeakMap<CanvasEdge, CanvasEdge>();

// Dragging in an open chapter, selecting and running redraw the map without
// changing what is arranged, so the last arrangement is kept.
let lastLayout: { key: string; places: ReturnType<typeof layoutGraph> } | undefined;

/** `layoutGraph` in rows. For boxes without parents or notes it never reads `position`. */
function placeBoxes(
  boxes: Parameters<typeof layoutGraph>[0],
  links: Parameters<typeof layoutGraph>[1],
): ReturnType<typeof layoutGraph> {
  const key = JSON.stringify([boxes.map(({ id, type, width, height }) => [id, type, width, height]), links]);
  if (lastLayout?.key !== key) lastLayout = { key, places: layoutGraph(boxes, links, "rows") };
  return lastLayout.places;
}

/** `real` with the drawn fields over it, the same object as last time when nothing differs. */
function drawn(
  real: CanvasNode,
  fields: Partial<CanvasNode>,
  data?: Record<string, unknown>,
): CanvasNode {
  const key = JSON.stringify([fields, data]);
  const last = drawnNodes.get(real);
  if (last?.key === key) return last.node;
  const node = { ...real, ...fields, ...(data ? { data: { ...real.data, ...data } } : {}) };
  drawnNodes.set(real, { key, node });
  return node;
}

/** Which frame each member is in. */
function framesOf(nodes: readonly CanvasNode[]): {
  frames: Map<string, CanvasNode>;
  owner: (node: CanvasNode) => string | undefined;
} {
  const frames = new Map(nodes.filter(isFrameNode).map((node) => [node.id, node]));
  return {
    frames,
    owner: (node) => (node.parentId !== undefined && frames.has(node.parentId) ? node.parentId : undefined),
  };
}

export function mapView(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  openIds: ReadonlySet<string>,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const { frames, owner } = framesOf(nodes);
  if (frames.size === 0) return { nodes, edges };

  const members = new Map<string, CanvasNode[]>([...frames.keys()].map((id) => [id, []]));
  const boxes: CanvasNode[] = [];
  const notes: CanvasNode[] = [];
  /** A node's box in the arrangement: itself, or the frame holding it. */
  const boxOf = new Map<string, string>();
  /** A hidden step, and the card that stands for it. */
  const cardOf = new Map<string, string>();
  for (const node of nodes) {
    const frame = owner(node);
    if (frame !== undefined) {
      members.get(frame)!.push(node);
      boxOf.set(node.id, frame);
      if (!openIds.has(frame)) cardOf.set(node.id, frame);
    } else if (node.type === NOTE_NODE_TYPE) {
      notes.push(node);
    } else {
      boxes.push(node);
      boxOf.set(node.id, node.id);
    }
  }

  const sized = boxes.map((node) => ({
    id: node.id,
    type: node.type,
    position: node.position,
    ...(isFrameNode(node) && !openIds.has(node.id) ? { width: CARD_WIDTH, height: CARD_HEIGHT } : sizeWithFrames(node)),
  }));
  /** The edges between two members of the same frame. */
  const inside = new Map<string, CanvasEdge[]>([...frames.keys()].map((id) => [id, []]));
  const links = edges.flatMap((edge) => {
    const source = boxOf.get(edge.source);
    const target = boxOf.get(edge.target);
    if (source === undefined || target === undefined) return [];
    if (source !== target) return [{ source, target }];
    inside.get(source)?.push(edge);
    return [];
  });
  // An open frame goes in without its members, so its inside stays as saved.
  const places = placeBoxes(sized, links);

  let x = 0;
  const notesTop = Math.max(0, ...sized.map((box) => places.get(box.id)!.y + box.height)) + ROW_GAP;
  const noteX = new Map<string, number>();
  for (const note of [...notes].sort((a, b) => a.position.x - b.position.x)) {
    noteX.set(note.id, x);
    x += sizeWithFrames(note).width + NOTE_GAP;
  }

  const view = nodes.map((node) => {
    const frame = owner(node);
    if (frame !== undefined) {
      // Not deletable or draggable either: a selected step keeps its selection
      // while folded away, and Delete or a group drag would still reach it.
      return openIds.has(frame) ? node : drawn(node, { hidden: true, draggable: false, deletable: false });
    }
    if (node.type === NOTE_NODE_TYPE) {
      return drawn(node, { position: { x: noteX.get(node.id)!, y: notesTop }, draggable: false });
    }
    const { x: left, y: top } = places.get(node.id)!;
    const position = { x: left, y: top };
    if (!isFrameNode(node)) return drawn(node, { position, draggable: false });
    if (openIds.has(node.id)) return drawn(node, { position, draggable: false }, { folded: false });
    const chapter = chapterProgress(members.get(node.id)!, inside.get(node.id)!);
    return drawn(
      node,
      {
        position,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        measured: { width: CARD_WIDTH, height: CARD_HEIGHT },
        handles: CARD_HANDLES,
        draggable: false,
        deletable: false,
      },
      // `executionStatus` is what colours the edges leaving the card.
      { folded: true, chapter, executionStatus: chapter.status },
    );
  });

  return { nodes: view, edges: mergeEdges(edges, cardOf) };
}

/** The edges between what is on screen: one line for each pair a card stands in. */
function mergeEdges(edges: readonly CanvasEdge[], cardOf: ReadonlyMap<string, string>): CanvasEdge[] {
  const pairs = new Set<string>();
  return edges.flatMap((edge) => {
    const source = cardOf.get(edge.source) ?? edge.source;
    const target = cardOf.get(edge.target) ?? edge.target;
    if (source === edge.source && target === edge.target) return [edge];
    if (source === target) return [];
    const merged = mergedEdge(edge, source, target);
    if (pairs.has(merged.id)) return [];
    pairs.add(merged.id);
    return [merged];
  });
}

function mergedEdge(edge: CanvasEdge, source: string, target: string): CanvasEdge {
  // A card has one socket a side; a step on screen keeps the one its edge uses.
  const sourceHandle = source === edge.source ? (edge.sourceHandle ?? null) : null;
  const targetHandle = target === edge.target ? (edge.targetHandle ?? null) : null;
  const id = MAP_EDGE_PREFIX + JSON.stringify([source, target, sourceHandle, targetHandle]);
  const last = mergedEdges.get(edge);
  if (last?.id === id) return last;
  const merged: CanvasEdge = {
    id,
    source,
    target,
    sourceHandle,
    targetHandle,
    type: "custom",
    selectable: false,
    deletable: false,
    focusable: false,
  };
  mergedEdges.set(edge, merged);
  return merged;
}

/**
 * The drawn map as what measures distance expects it (the run camera): no
 * frames, every position on the canvas, and a folded step standing where its
 * card does.
 */
export function flatMapNodes(drawnNodes: readonly CanvasNode[]): CanvasNode[] {
  const byId = nodesById(drawnNodes);
  return drawnNodes.flatMap((node) => {
    if (isFrameNode(node)) return [];
    const card = node.hidden && node.parentId !== undefined ? byId.get(node.parentId) : undefined;
    const flat: CanvasNode = {
      ...node,
      position: card ? card.position : absoluteNodePosition(node, byId),
      ...(card ? { hidden: false, measured: { width: CARD_WIDTH, height: CARD_HEIGHT } } : {}),
    };
    delete flat.parentId;
    delete flat.extent;
    return [flat];
  });
}

/** What is on screen, at its place on the canvas: the minimap and keyboard focus. */
export function visibleMapNodes(drawnNodes: readonly CanvasNode[]): CanvasNode[] {
  const byId = nodesById(drawnNodes);
  return drawnNodes
    .filter((node) => !node.hidden)
    .map((node) =>
      node.parentId === undefined ? node : { ...node, position: absoluteNodePosition(node, byId) },
    );
}

/** The reported node with everything the view set put back as `real` has it. */
function asReal(item: CanvasNode, real: CanvasNode): CanvasNode {
  const node: Record<string, unknown> = { ...item };
  for (const field of DRAWN_FIELDS) {
    if (field in real) node[field] = real[field];
    else delete node[field];
  }
  return { ...(node as CanvasNode), data: withoutDrawnData(item) };
}

function withoutDrawnData(item: CanvasNode): CanvasNode["data"] {
  const next = { ...item.data };
  for (const key of DRAWN_DATA) delete next[key];
  // A frame never runs, so a status on one is the card's. A step's is its own.
  if (isFrameNode(item)) delete next.executionStatus;
  return next;
}

function isResize(change: Extract<NodeChange<CanvasNode>, { type: "dimensions" }>): boolean {
  return Boolean(change.resizing || change.setAttributes);
}

/** A card, or a step inside one: deleting it would delete what nobody can see. */
function isUnseen(framed: { readonly isHidden: boolean; readonly isCard: boolean }): boolean {
  return framed.isCard || framed.isHidden;
}

/** A change to a node the view placed, hid or folded: only what the user did to it is kept. */
function placedChange(
  change: Exclude<NodeChange<CanvasNode>, { type: "add" | "select" }>,
  real: CanvasNode,
  /** A frame, or a step folded away inside one. */
  framed: { readonly isFrame: boolean; readonly isHidden: boolean; readonly isCard: boolean },
): NodeChange<CanvasNode>[] {
  switch (change.type) {
    case "replace":
      return [{ ...change, item: asReal(change.item, real) }];
    case "remove":
      return isUnseen(framed) ? [] : [change];
    case "position":
      return [];
    case "dimensions":
      // A loose step is drawn at its own size, and needs what React Flow
      // measured; a resize, and anything about a card or frame, is the view's.
      return framed.isFrame || framed.isHidden || isResize(change) ? [] : [change];
  }
}

function addedNode(item: CanvasNode, real: CanvasNode | undefined): CanvasNode {
  return real ? asReal(item, real) : { ...item, data: withoutDrawnData(item) };
}

/**
 * What React Flow reported about the drawn nodes, as changes safe to apply to
 * the real ones. Steps inside an open chapter are drawn as they are saved, so
 * theirs pass; everything else was placed by the view.
 */
export function toRealChanges(
  changes: NodeChange<CanvasNode>[],
  realNodes: readonly CanvasNode[],
  openIds: ReadonlySet<string>,
): NodeChange<CanvasNode>[] {
  const { frames, owner } = framesOf(realNodes);
  if (frames.size === 0) return changes;
  const byId = new Map(realNodes.map((node) => [node.id, node]));

  return changes.flatMap((change): NodeChange<CanvasNode>[] => {
    if (change.type === "select") return [change];
    if (change.type === "add") return [{ ...change, item: addedNode(change.item, byId.get(change.item.id)) }];
    const real = byId.get(change.id);
    if (real === undefined) return [change];

    const frame = owner(real);
    if (frame !== undefined && openIds.has(frame)) {
      return change.type === "replace" ? [{ ...change, item: addedNode(change.item, undefined) }] : [change];
    }
    const isFrame = frames.has(real.id);
    return placedChange(change, real, {
      isFrame,
      isHidden: frame !== undefined,
      isCard: isFrame && !openIds.has(real.id),
    });
  });
}

export function toRealEdgeChanges(changes: EdgeChange<CanvasEdge>[]): EdgeChange<CanvasEdge>[] {
  return changes.filter((change) => !isMapEdgeId(change.type === "add" ? change.item.id : change.id));
}
