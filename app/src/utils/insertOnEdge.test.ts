import { describe, expect, it } from "vitest";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import { absoluteNodePosition, isFrameNode, nodesById, sizeWithFrames } from "./canvasGroups";
import { insertOnEdge, onlyLine } from "./insertOnEdge";
import { standClear } from "./stepPlacement";

function step(id: string, x: number, y: number, extra: Partial<CanvasNode> & { config?: object } = {}): CanvasNode {
  const { config = {}, ...rest } = extra;
  const type = rest.type ?? "http-request";
  // As the canvas measures the closed steps.
  const measured = { width: type === "start" || type === "end" ? 180 : 250, height: 77 };
  return { id, position: { x, y }, measured, data: { config: config as Record<string, unknown> }, ...rest, type };
}

const frame = (id: string, x: number, y: number, width: number, height: number): CanvasNode => ({
  id,
  type: "group",
  position: { x, y },
  width,
  height,
  data: { config: {} },
});

const line = (source: string, target: string, extra: Partial<CanvasEdge> = {}): CanvasEdge => ({
  id: `${source}>${target}`,
  source,
  target,
  type: "custom",
  ...extra,
});

const added = (type = "http-request", config: Record<string, unknown> = {}): CanvasNode => ({
  id: "new",
  type,
  position: { x: 0, y: 0 },
  data: { config },
});

interface Case {
  readonly nodes: CanvasNode[];
  readonly edges: CanvasEdge[];
  readonly node?: CanvasNode;
  readonly layout?: CanvasLayout;
  /** The frame the new step joins. */
  readonly into?: string;
  readonly at: { x: number; y: number };
  /** Where each step or frame that had to move is now. */
  readonly moved?: Record<string, [number, number]>;
  readonly grown?: Record<string, [number, number]>;
  /** The two new lines, as `[source, output, target, label]`. */
  readonly lines?: unknown[];
}

const newWorkflow = [step("s", 100, 100, { type: "start" }), step("e", 500, 100, { type: "end" })];
const plain = [
  ["s", null, "new", undefined],
  ["new", null, "e", undefined],
];
const apart = (b: CanvasNode) => [step("a", 0, 0), b];

const cases: Record<string, Case> = {
  "Start to End in a new workflow": {
    nodes: newWorkflow,
    edges: [line("s", "e")],
    at: { x: 370, y: 100 },
    moved: { e: [740, 100] },
    lines: plain,
  },
  "enough room, so nothing moves": {
    nodes: apart(step("b", 800, 0)),
    edges: [line("a", "b")],
    at: { x: 385, y: 0 },
  },
  "too little room, so the row behind moves as one": {
    nodes: [...apart(step("b", 340, 0)), step("c", 680, 0), step("other", 340, 300)],
    edges: [line("a", "b"), line("b", "c")],
    at: { x: 340, y: 0 },
    moved: { b: [710, 0], c: [1050, 0] },
  },
  "the target begins a new row": {
    nodes: apart(step("b", 0, 300)),
    edges: [line("a", "b")],
    at: { x: 340, y: 0 },
  },
  "a third step under the line": {
    nodes: [...apart(step("b", 800, 0)), step("c", 400, 0)],
    edges: [line("a", "b")],
    at: { x: 385, y: 101 },
  },
  "the Fail line of an assertion": {
    nodes: [step("a", 0, 0, { type: "assertion" }), step("b", 800, 0)],
    edges: [line("a", "b", { sourceHandle: "fail", label: "Fail" })],
    at: { x: 385, y: 0 },
    lines: [
      ["a", "fail", "new", "Fail"],
      ["new", null, "b", undefined],
    ],
  },
  "a new assertion passes on": {
    nodes: newWorkflow,
    edges: [line("s", "e")],
    node: added("assertion"),
    at: { x: 370, y: 100 },
    moved: { e: [740, 100] },
    lines: [
      ["s", null, "new", undefined],
      ["new", "pass", "e", "Pass"],
    ],
  },
  "a stream carries on from complete": {
    nodes: apart(step("b", 800, 0)),
    edges: [line("a", "b")],
    node: added("sse"),
    at: { x: 385, y: 0 },
    lines: [
      ["a", null, "new", undefined],
      ["new", "complete", "b", undefined],
    ],
  },
  "so does a server-streaming call": {
    nodes: apart(step("b", 800, 0)),
    edges: [line("a", "b", { targetHandle: "in" })],
    node: added("grpc", { callType: "server-streaming" }),
    at: { x: 385, y: 0 },
    lines: [
      ["a", null, "new", undefined],
      ["new", "complete", "b", undefined],
    ],
  },
  "both ends in a frame, which grows and pushes what it reaches": {
    nodes: [
      frame("f", 0, 0, 650, 150),
      step("a", 28, 40, { parentId: "f" }),
      step("b", 370, 40, { parentId: "f" }),
      step("beside", 700, 20),
      step("far", 700, 400),
    ],
    edges: [line("a", "b")],
    into: "f",
    at: { x: 368, y: 40 },
    moved: { b: [738, 40], beside: [1066, 20] },
    grown: { f: [1016, 188] },
  },
  "a frame that grows down pushes what is below it": {
    nodes: [
      frame("f", 0, 0, 900, 150),
      step("a", 28, 40, { parentId: "f" }),
      step("b", 600, 40, { parentId: "f" }),
      step("c", 340, 40, { parentId: "f" }),
      step("below", 300, 180),
    ],
    edges: [line("a", "b")],
    into: "f",
    at: { x: 368, y: 141 },
    moved: { b: [738, 40], below: [300, 319] },
    grown: { f: [1016, 289] },
  },
  "ends in two frames": {
    nodes: [
      frame("f", 0, 0, 400, 200),
      frame("g", 450, 0, 400, 200),
      step("a", 28, 60, { parentId: "f" }),
      step("b", 28, 60, { parentId: "g" }),
    ],
    edges: [line("a", "b")],
    at: { x: 490, y: 40 },
    moved: { g: [860, 0] },
  },
  "in the Map the new step joins the chapter of its source": {
    nodes: [frame("f", 0, 0, 400, 200), step("a", 28, 60, { parentId: "f" }), step("b", 900, 0)],
    edges: [line("a", "b")],
    layout: "map",
    into: "f",
    at: { x: 368, y: 60 },
    grown: { f: [676, 208] },
  },
  "in the Map it joins the chapter of the target when the source has none": {
    nodes: [frame("f", 500, 0, 400, 200), step("a", 0, 0), step("b", 28, 60, { parentId: "f" })],
    edges: [line("a", "b")],
    layout: "map",
    into: "f",
    at: { x: 28, y: 60 },
    moved: { b: [398, 60] },
    grown: { f: [676, 208] },
  },
  "a note covers what it likes": {
    nodes: [...apart(step("b", 800, 0)), step("n", 385, 0, { type: "note" })],
    edges: [line("a", "b")],
    at: { x: 385, y: 0 },
  },
};

/** The pairs of steps that lie on each other: in one level, and as drawn. */
function covered(nodes: readonly CanvasNode[]): string[] {
  const byId = nodesById(nodes);
  const steps = nodes.filter((node) => node.type !== "note");
  const boxes = steps.map((node) => ({ node, ...absoluteNodePosition(node, byId), ...sizeWithFrames(node) }));
  return boxes.flatMap((a, i) =>
    boxes
      .slice(i + 1)
      .filter(
        (b) =>
          // A frame lies under its own members and under no one else's step.
          a.node.id !== b.node.parentId &&
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height,
      )
      .map((b) => `${a.node.id} on ${b.node.id}`),
  );
}

/** What every row has to keep: nothing new is covered, and nothing else changed. */
function checkKept(before: Case, after: { nodes: CanvasNode[]; edges: CanvasEdge[] }): void {
  expect(covered(after.nodes).filter((pair) => !covered(before.nodes).includes(pair))).toEqual([]);
  const changed = (node: CanvasNode) => {
    const moved = before.moved?.[node.id];
    const grown = before.grown?.[node.id];
    return {
      ...node,
      ...(moved ? { position: { x: moved[0], y: moved[1] } } : {}),
      ...(grown ? { width: grown[0], height: grown[1] } : {}),
    };
  };
  expect(after.nodes.filter((node) => node.id !== "new")).toEqual(before.nodes.map(changed));
  const old = before.edges[0]!;
  expect(after.edges.slice(2)).toEqual(before.edges.slice(1));
  expect(after.edges.slice(0, 2).map((edge) => [edge.source, edge.target])).toEqual([
    [old.source, "new"],
    ["new", old.target],
  ]);
  expect(after.edges[1]!.targetHandle ?? null).toBe(old.targetHandle ?? null);
  // A frame stands before its members.
  after.nodes.forEach((node, i) => {
    if (node.parentId) expect(after.nodes.findIndex((other) => other.id === node.parentId)).toBeLessThan(i);
  });
}

describe("insertOnEdge", () => {
  it.each(Object.entries(cases))("%s", (_name, row) => {
    const result = insertOnEdge(row.nodes, row.edges, row.edges[0]!.id, row.node ?? added(), row.layout ?? "rows")!;

    const node = result.nodes.find((candidate) => candidate.id === "new")!;
    expect([node.parentId, node.position, node.selected]).toEqual([row.into, row.at, true]);
    if (row.lines) {
      expect(
        result.edges.slice(0, 2).map((edge) => [edge.source, edge.sourceHandle ?? null, edge.target, edge.label]),
      ).toEqual(row.lines);
    }
    checkKept(row, result);
  });

  it("keeps the order and the names of two branches", () => {
    const nodes = [step("a", 0, 0), step("b", 800, 0), step("c", 800, 200)];
    const edges = [line("a", "c", { label: "Branch 0" }), line("a", "b", { label: "Branch 1" })];

    const result = insertOnEdge(nodes, edges, "a>c", added(), "rows")!;

    expect(result.edges.map((edge) => [edge.source, edge.target, edge.label])).toEqual([
      ["a", "new", "Branch 0"],
      ["new", "c", undefined],
      ["a", "b", "Branch 1"],
    ]);
  });

  it("gives its lines the ids a hand-drawn connection gets", () => {
    const nodes = [step("a", 0, 0, { type: "assertion" }), step("b", 800, 0)];

    const result = insertOnEdge(nodes, [line("a", "b", { sourceHandle: "pass" })], "a>b", added(), "rows")!;

    expect(result.edges.map((edge) => edge.id)).toEqual(["reactflow__edge-apass-new", "xy-edge__new-b"]);
  });

  it.each([
    ["the line is gone", "gone", added()],
    ["a note cannot stand on a line", "s>e", added("note")],
    ["nor can an End", "s>e", added("end")],
  ])("does nothing when %s", (_name, id, node) => {
    expect(insertOnEdge(newWorkflow, [line("s", "e")], id, node, "rows")).toBeNull();
  });
});

describe("onlyLine", () => {
  const more = [...newWorkflow, step("a", 300, 300)];
  const framed = [...newWorkflow, step("n", 0, 300, { type: "note" }), frame("f", 0, 300, 400, 200)];
  it.each([
    ["a new workflow", newWorkflow, [line("s", "e")], "s>e"],
    ["notes and frames do not count", framed, [line("s", "e")], "s>e"],
    ["a step waits to be connected", more, [line("s", "e")], null],
    ["Start and End are not connected", newWorkflow, [], null],
    ["the line runs the wrong way", newWorkflow, [line("e", "s")], null],
    ["there is a step on the line", more, [line("s", "a"), line("a", "e")], null],
  ])("%s", (_name, nodes, edges, id) => {
    expect(onlyLine(nodes, edges)).toBe(id);
  });
});

describe("standClear", () => {
  const on = (x: number, y: number, extra: Partial<CanvasNode> = {}) => step("new", x, y, extra);

  it("leaves a step in a free place where it was put", () => {
    const nodes = [step("a", 0, 0), on(400, 0), step("n", 400, 0, { type: "note" })];
    expect(standClear(nodes, "new")).toEqual(nodes);
  });

  it("moves it below a step it landed on, also one in a frame", () => {
    const nodes = [frame("f", 0, 0, 400, 200), step("a", 28, 60, { parentId: "f" }), on(40, 40)];

    const node = standClear(nodes, "new").find((candidate) => candidate.id === "new")!;

    expect(node.position).toEqual({ x: 40, y: 161 });
  });

  it("grows the frame of a step that had to move down in it", () => {
    const nodes = [frame("f", 0, 0, 400, 150), step("a", 28, 40, { parentId: "f" }), on(40, 40, { parentId: "f" })];

    const result = standClear(nodes, "new");

    expect(result.filter(isFrameNode).map((node) => node.height)).toEqual([246]);
  });
});
