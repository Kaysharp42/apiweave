import { describe, expect, it } from "vitest";
import { formatRunIteration } from "./formatRunIteration";

describe("formatRunIteration", () => {
  it("keeps the data-driven label as Iteration i/n", () => {
    expect(formatRunIteration({ groupId: "g", index: 3, count: 10 })).toBe(
      "Iteration 3/10",
    );
  });

  it("labels a load iteration Load run without index or count", () => {
    const label = formatRunIteration({
      groupId: "g",
      index: 1734,
      count: 2000,
      load: true,
    });
    expect(label).toBe("Load run");
    expect(label).not.toMatch(/\d/);
  });
});
