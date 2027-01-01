import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CanvasNode } from "../types/CanvasNode";
import { useMapPlacement } from "./useMapPlacement";

const node = (id: string, x: number, y: number, extra: Partial<CanvasNode> = {}): CanvasNode => ({
  id,
  type: "delay",
  position: { x, y },
  data: { label: id, config: {} },
  ...extra,
});

const chapter = node("f", 500, 500, { type: "group", width: 700, height: 300 });
const member = node("b", 40, 40, { parentId: "f" });
const NODES = [chapter, node("a", 0, 0), member];
/** The chapter as a map draws it open: somewhere else than it is saved. */
const OPEN = { ...chapter, position: { x: 2000, y: 0 }, data: { ...chapter.data, folded: false } };

describe("useMapPlacement", () => {
  it.each([
    ["moves a new step off the one it was put on", false, { x: 20, y: 20 }, undefined, { x: 20, y: 144 }],
    ["does so inside a frame, in its coordinates", false, { x: 560, y: 560 }, "f", { x: 60, y: 184 }],
    ["does so inside an open chapter of a map", true, { x: 2060, y: 60 }, "f", { x: 60, y: 184 }],
    ["leaves a loose step of a map below everything", true, { x: 20, y: 20 }, undefined, { x: 0, y: 744 }],
  ])("%s", (_name, isMap, at, parentId, position) => {
    const drawn = isMap ? [OPEN] : NODES;
    const { result } = renderHook(() => useMapPlacement(isMap, drawn, () => {}));

    const added = result.current.placeNode(NODES, node("new", at.x, at.y)).find((item) => item.id === "new")!;

    expect([added.parentId, added.position]).toEqual([parentId, position]);
  });
});
