import { describe, expect, it } from "vitest";
import { suggestedLimitMs } from "./responseTimeLimit";

describe("suggestedLimitMs", () => {
  it.each([
    [420, 550],
    [120, 170],
    [100, 150],
    [1000, 1300],
    [0, 50],
  ])("suggests a limit for %i ms usual", (usualMs, expected) => {
    expect(suggestedLimitMs(usualMs)).toBe(expected);
  });
});
