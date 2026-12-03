import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Node } from "@xyflow/react";
import type { CanvasNode, NodePaletteItem } from "../types";
import useCanvasDrop, { createCanvasNode } from "./useCanvasDrop";
import {
  builtInNodePaletteSections,
  paletteDragData,
} from "./useNodePaletteSections";

function drop(data: Record<string, string>): CanvasNode {
  const nodes: Node[] = [];
  const setNodes = vi.fn((updater: (current: Node[]) => Node[]) => {
    nodes.splice(0, nodes.length, ...updater([]));
  });
  const { result } = renderHook(() =>
    useCanvasDrop({
      reactFlowInstanceRef: {
        current: { screenToFlowPosition: () => ({ x: 10, y: 20 }) },
      },
      setNodes,
    }),
  );

  act(() => {
    result.current.onDrop({
      preventDefault: () => undefined,
      clientX: 0,
      clientY: 0,
      dataTransfer: {
        getData: (key: string) => data[key] ?? "",
      },
    } as unknown as React.DragEvent);
  });

  const [node] = nodes;
  if (node === undefined) throw new Error("drop produced no node");
  return node as CanvasNode;
}

const paletteItems = builtInNodePaletteSections.flatMap(
  (section) => section.nodes,
);

/**
 * A drop must read exactly like adding the same row from the palette or the
 * right-click menu: the palette's own label, never a title-cased node type.
 */
describe("a node dropped from the palette", () => {
  it.each(paletteItems.map((item) => [item.label, item] as const))(
    "is named like its palette row: %s",
    (_label, item: NodePaletteItem) => {
      expect(drop(paletteDragData(item)).data.label).toBe(item.label);
    },
  );

  it.each(paletteItems.map((item) => [item.label, item] as const))(
    "matches a click on the same row: %s",
    (_label, item: NodePaletteItem) => {
      const dropped = drop(paletteDragData(item));
      const clicked = createCanvasNode(item, { x: 10, y: 20 });
      expect(dropped.data.label).toBe(clicked.data.label);
      expect(dropped.data.config).toEqual(clicked.data.config);
      if (item.method) expect(clicked.data.config?.method).toBe(item.method);
    },
  );

  it("falls back to the catalogue label, not a title-cased type", () => {
    // A payload with no template is the path that used to read "Http Request".
    expect(
      drop({
        "application/reactflow": "http-request",
        "application/reactflow-method": "GET",
      }).data.label,
    ).toBe("GET request");
  });
});
