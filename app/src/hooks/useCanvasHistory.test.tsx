import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import useCanvasHistory from "./useCanvasHistory";

const edges: CanvasEdge[] = [];

function graph(x: number): CanvasNode[] {
  return [
    {
      id: "n0",
      type: "http-request",
      position: { x, y: 0 },
      data: { label: "Step", config: {} },
    },
  ];
}

function mountHistory() {
  return renderHook(() => {
    const [nodes, setNodes] = useState<CanvasNode[]>(() => graph(0));
    const history = useCanvasHistory({
      nodes,
      edges,
      variables: {},
      resetKey: 0,
      enabled: true,
      apply: (entry) => setNodes(entry.nodes),
    });
    return { ...history, setNodes };
  });
}

describe("useCanvasHistory", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps redo after an undo restores a state", () => {
    vi.useFakeTimers();
    const { result } = mountHistory();

    act(() => result.current.setNodes(graph(1)));
    act(() => vi.advanceTimersByTime(500));
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    act(() => result.current.undo());
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    // The post-apply record timer must not record the restored state as new
    // and drop the redo tail.
    act(() => vi.advanceTimersByTime(500));
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
  });
});
