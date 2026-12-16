// @vitest-environment jsdom
import "../../__tests__/setup";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { RunMarkSymbolProps } from "../../types/RunMarkSymbolProps";
import { RunMarkSymbol } from "./RunMarkSymbol";

afterEach(cleanup);

const STATUSES: ReadonlyArray<RunMarkSymbolProps["status"]> = ["failed", "running", "pending", "cancelled", "interrupted", "skipped"];

describe("RunMarkSymbol", () => {
  it("draws every status as a shape of its own, so colour never tells them apart", () => {
    const shapes = STATUSES.map((status) => {
      const { container, unmount } = render(<RunMarkSymbol status={status} />);
      const shape = [...(container.querySelector("svg")?.classList ?? [])].find((name) => name.startsWith("lucide-") && name !== "lucide") ?? "";
      unmount();
      return shape;
    });
    expect(shapes.every((shape) => shape !== "")).toBe(true);
    expect(new Set(shapes).size).toBe(STATUSES.length);
  });
});
