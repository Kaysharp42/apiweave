import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasEdge } from "../types/CanvasEdge";
import type { CanvasNode } from "../types/CanvasNode";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import useCanvasHistory from "./useCanvasHistory";
import type { CanvasLayout } from "@shared/types/CanvasLayout";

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
    const [browser, setBrowser] = useState<WorkflowBrowserSettings>({});
    const [canvasLayout, setCanvasLayout] = useState<CanvasLayout | null>(null);
    const history = useCanvasHistory({
      nodes,
      edges,
      variables: {},
      browser,
      canvasLayout,
      resetKey: 0,
      enabled: true,
      apply: (entry) => {
        setNodes(entry.nodes);
        setBrowser(entry.browser);
        setCanvasLayout(entry.canvasLayout);
      },
    });
    return { ...history, nodes, setNodes, browser, setBrowser, canvasLayout, setCanvasLayout };
  });
}

describe("useCanvasHistory", () => {
  afterEach(() => vi.useRealTimers());

  it("undoes an auto-layout's positions and layout as one step", () => {
    vi.useFakeTimers();
    const { result } = mountHistory();

    act(() => {
      result.current.setNodes(graph(1));
      result.current.setCanvasLayout("rows");
    });
    act(() => vi.advanceTimersByTime(500));
    // A layout that moves nothing is still an edit of its own.
    act(() => result.current.setCanvasLayout("line"));
    act(() => vi.advanceTimersByTime(500));

    act(() => result.current.undo());
    expect(result.current.canvasLayout).toBe("rows");
    act(() => result.current.undo());
    expect(result.current.canvasLayout).toBeNull();
    expect(result.current.nodes[0]!.position.x).toBe(0);
  });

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

  it("undoes a first recording's steps and browser settings together", () => {
    vi.useFakeTimers();
    const { result } = mountHistory();

    act(() => {
      result.current.setNodes(graph(1));
      result.current.setBrowser({ locale: "fr-FR", timezoneId: "Europe/Paris" });
    });
    act(() => vi.advanceTimersByTime(500));
    expect(result.current.canUndo).toBe(true);

    act(() => result.current.undo());

    expect(result.current.browser).toEqual({});
    expect(result.current.canUndo).toBe(false);
  });
});
