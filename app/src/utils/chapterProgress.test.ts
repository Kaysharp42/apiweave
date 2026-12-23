import { describe, expect, it } from "vitest";
import type { CanvasNode } from "../types/CanvasNode";
import { chapterProgress } from "./chapterProgress";

const steps = (...statuses: (string | undefined)[]): CanvasNode[] =>
  statuses.map((executionStatus, i) => ({
    id: `s${i}`,
    type: "delay",
    position: { x: 0, y: 0 },
    data: executionStatus ? { executionStatus } : {},
  }));

describe("chapterProgress", () => {
  it.each([
    ["idle", [undefined, undefined]],
    ["idle", ["success", undefined]],
    ["idle", ["skipped", "skipped"]],
    ["success", ["success", "skipped", "warning"]],
    ["running", ["success", "running"]],
    ["error", ["running", "error"]],
  ] as const)("is %s for %j", (status, statuses) => {
    expect(chapterProgress(steps(...statuses)).status).toBe(status);
  });

  it("counts steps only and names the first failure", () => {
    const note: CanvasNode = { id: "n", type: "note", position: { x: 0, y: 0 }, data: {} };
    expect(chapterProgress([note, ...steps("skipped", "error", "error", undefined)])).toMatchObject({
      total: 4,
      done: 3,
      failedStep: { id: "s1", name: "Delay" },
    });
  });
});
