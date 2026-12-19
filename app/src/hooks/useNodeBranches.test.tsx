import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  useIncomingBranches,
  useOutgoingBranchCount,
} from "./useNodeBranches";
import type { BranchInfo } from "../types/BranchInfo";

const nodes: Node[] = [
  { id: "a", position: { x: 0, y: 0 }, data: { label: "A label" } },
  { id: "b", position: { x: 0, y: 0 }, data: {} },
  { id: "c", position: { x: 0, y: 0 }, data: {} },
  { id: "merge", position: { x: 0, y: 0 }, data: {} },
  { id: "z", position: { x: 0, y: 0 }, data: {} },
];

let flow: ReactFlowInstance | null = null;
const seen = {
  outgoing: [] as number[],
  incoming: [] as BranchInfo[][],
};

function Controller() {
  flow = useReactFlow();
  return null;
}

function Outgoing({ id }: { id: string }) {
  seen.outgoing.push(useOutgoingBranchCount(id));
  return null;
}

function Incoming({ id }: { id: string }) {
  seen.incoming.push(useIncomingBranches(id));
  return null;
}

const TWO_INCOMING: Edge[] = [
  { id: "e1", source: "a", target: "merge", label: "yes" },
  { id: "e2", source: "b", target: "merge" },
];

describe("node branch hooks", () => {
  beforeEach(() => {
    flow = null;
    seen.outgoing = [];
    seen.incoming = [];
  });

  it("counts outgoing edges and updates when edges change", () => {
    const { unmount } = render(
      <ReactFlowProvider defaultNodes={nodes} defaultEdges={[]}>
        <Controller />
        <Outgoing id="a" />
      </ReactFlowProvider>,
    );
    expect(seen.outgoing.at(-1)).toBe(0);
    unmount();

    seen.outgoing = [];
    render(
      <ReactFlowProvider
        defaultNodes={nodes}
        defaultEdges={[
          { id: "e1", source: "a", target: "b" },
          { id: "e2", source: "a", target: "c" },
        ]}
      >
        <Controller />
        <Outgoing id="a" />
      </ReactFlowProvider>,
    );
    expect(seen.outgoing.at(-1)).toBe(2);

    act(() => {
      flow!.setEdges([{ id: "e1", source: "a", target: "b" }]);
    });
    expect(seen.outgoing.at(-1)).toBe(1);
  });

  it("counts edges that differ only by source handle", () => {
    render(
      <ReactFlowProvider
        defaultNodes={nodes}
        defaultEdges={[
          { id: "e1", source: "a", target: "b", sourceHandle: "pass" },
          { id: "e2", source: "a", target: "c", sourceHandle: "fail" },
        ]}
      >
        <Controller />
        <Outgoing id="a" />
      </ReactFlowProvider>,
    );
    expect(seen.outgoing.at(-1)).toBe(2);
  });

  it("derives incoming branches in edge order with fallbacks", () => {
    render(
      <ReactFlowProvider defaultNodes={nodes} defaultEdges={TWO_INCOMING}>
        <Controller />
        <Incoming id="merge" />
      </ReactFlowProvider>,
    );
    expect(seen.incoming.at(-1)).toEqual([
      { index: 0, nodeId: "a", label: "A label", edgeLabel: "yes" },
      { index: 1, nodeId: "b", label: "b", edgeLabel: "Branch 1" },
    ]);
  });

  it("follows the edge array order", () => {
    render(
      <ReactFlowProvider
        defaultNodes={nodes}
        defaultEdges={[TWO_INCOMING[1]!, TWO_INCOMING[0]!]}
      >
        <Controller />
        <Incoming id="merge" />
      </ReactFlowProvider>,
    );
    expect(seen.incoming.at(-1)).toEqual([
      { index: 0, nodeId: "b", label: "b", edgeLabel: "Branch 0" },
      { index: 1, nodeId: "a", label: "A label", edgeLabel: "yes" },
    ]);
  });

  it("returns no incoming branches when none enter the node", () => {
    render(
      <ReactFlowProvider defaultNodes={nodes} defaultEdges={[]}>
        <Controller />
        <Incoming id="merge" />
      </ReactFlowProvider>,
    );
    expect(seen.incoming.at(-1)).toEqual([]);
  });

  it("updates incoming branches when an edge is added", () => {
    render(
      <ReactFlowProvider defaultNodes={nodes} defaultEdges={TWO_INCOMING}>
        <Controller />
        <Incoming id="merge" />
      </ReactFlowProvider>,
    );
    expect(seen.incoming.at(-1)).toHaveLength(2);

    act(() => {
      flow!.setEdges([
        ...TWO_INCOMING,
        { id: "e3", source: "c", target: "merge" },
      ]);
    });
    expect(seen.incoming.at(-1)).toHaveLength(3);
  });

  it("updates incoming branches when a source node is renamed", () => {
    render(
      <ReactFlowProvider defaultNodes={nodes} defaultEdges={TWO_INCOMING}>
        <Controller />
        <Incoming id="merge" />
      </ReactFlowProvider>,
    );
    expect(seen.incoming.at(-1)?.[0]?.label).toBe("A label");

    act(() => {
      flow!.updateNodeData("a", { label: "Renamed" });
    });
    expect(seen.incoming.at(-1)?.[0]?.label).toBe("Renamed");
  });

  it("does not re-render nodes on unrelated changes", () => {
    render(
      <ReactFlowProvider defaultNodes={nodes} defaultEdges={TWO_INCOMING}>
        <Controller />
        <Outgoing id="z" />
        <Incoming id="merge" />
      </ReactFlowProvider>,
    );
    const outgoingBefore = seen.outgoing.length;
    const incomingBefore = seen.incoming.length;
    const prevIncoming = seen.incoming.at(-1);

    act(() => {
      flow!.updateNode("a", { position: { x: 50, y: 50 } });
    });

    expect(seen.outgoing).toHaveLength(outgoingBefore);
    expect(seen.incoming).toHaveLength(incomingBefore);
    expect(seen.incoming.at(-1)).toBe(prevIncoming);
  });
});
