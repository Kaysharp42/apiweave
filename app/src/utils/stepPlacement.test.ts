import { describe, expect, it } from "vitest";
import type { StepBox } from "../types/StepBox";
import { freeSpot, pushRight } from "./stepPlacement";

const box = (id: string, x: number, y: number, height = 100): StepBox => ({ id, x, y, width: 200, height });

describe("freeSpot", () => {
  const wanted = { x: 0, y: 0, width: 200, height: 100 };
  it.each([
    ["nothing hit", [box("a", 200, 0), box("b", 0, 100)], 0],
    ["one hit", [box("a", 50, 50)], 174],
    ["two below each other", [box("b", 0, 150), box("a", 50, 50)], 274],
  ])("%s", (_name, boxes, y) => {
    expect(freeSpot(boxes, wanted)).toEqual({ x: 0, y });
  });
});

describe("pushRight", () => {
  const row = [box("a", 0, 0), box("b", 290, 0), box("c", 580, 0), box("d", 870, 0)];
  it.each([
    ["a row of four moves as one", row, ["a", "b", "c", "d"]],
    ["another row stays", [...row, box("below", 290, 200)], ["a", "b", "c", "d"]],
    ["a step behind the first one stays", [...row, box("behind", -290, 0)], ["a", "b", "c", "d"]],
    [
      "a tall step takes what is in its way in the row below",
      [box("a", 0, 0), box("tall", 290, 0, 400), box("low", 580, 300)],
      ["a", "tall", "low"],
    ],
  ])("%s", (_name, boxes, moved) => {
    expect([...pushRight(boxes, "a", 100)]).toEqual(moved);
  });
});
