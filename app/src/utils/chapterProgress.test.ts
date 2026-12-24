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
    expect(chapterProgress(steps(...statuses), []).status).toBe(status);
  });

  // s0 asserts: pass leads to s1, fail to s2 and then s3; s1 and s3 join at s4.
  it.each([
    ["success", 5, ["success", "success", undefined, undefined, "success"]],
    ["idle", 4, ["success", "success", undefined, undefined, undefined]],
    ["idle", 3, ["success", undefined, undefined, undefined, undefined]],
    ["idle", 0, [undefined, undefined, undefined, undefined, undefined]],
  ] as const)("does not wait for a branch the run did not take: %s, %i done", (status, done, statuses) => {
    const edges = [
      { source: "s0", target: "s1", sourceHandle: "pass" },
      { source: "s0", target: "s2", sourceHandle: "fail" },
      { source: "s2", target: "s3" },
      { source: "s1", target: "s4" },
      { source: "s3", target: "s4" },
    ];
    expect(chapterProgress(steps(...statuses), edges)).toMatchObject({ status, done, total: 5 });
  });

  it("counts steps only and names the first failure", () => {
    const note: CanvasNode = { id: "n", type: "note", position: { x: 0, y: 0 }, data: {} };
    expect(chapterProgress([note, ...steps("skipped", "error", "error", undefined)], [])).toMatchObject({
      total: 4,
      done: 3,
      failedStep: { id: "s1", name: "Delay" },
    });
  });

  it("lists what the steps call once each, and marks them in the order they run", () => {
    const step = (id: string, type: string, label: string, config = {}): CanvasNode =>
      ({ id, type, position: { x: 0, y: 0 }, data: { label, config } }) as CanvasNode;
    const members = [
      step("check", "assertion", "assert"),
      step("again", "http-request", "call", { method: "GET", url: "https://api.example.com/orders?page=1" }),
      step("call", "http-request", "call", { method: "GET", url: "{{env.base}}/orders" }),
      step("one", "http-request", "Read", { method: "GET", url: "{{env.base}}/orders/{{variables.orderId}}" }),
    ];
    const edges = [["call", "check"], ["check", "again"], ["again", "one"]].map(([source, target]) => ({ source: source!, target: target! }));
    const { calls, steps: marks } = chapterProgress(members, edges);
    expect(calls).toEqual([
      { name: "call", target: "GET /orders" },
      { name: "Read", target: "GET /orders/{orderId}" },
    ]);
    expect(marks.map(({ isCall }) => isCall)).toEqual([true, false, true, true]);
  });
});
