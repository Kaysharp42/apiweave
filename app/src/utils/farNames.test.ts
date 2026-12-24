import { describe, expect, it } from "vitest";
import { detailLevel, farNameSize } from "./farNames";

describe("far names", () => {
  it("grows a name as the canvas zooms out, up to its largest size", () => {
    expect([1, 0.5, 0.34, 0.1].map((zoom) => Math.round(farNameSize(zoom)))).toEqual([
      13, 22, 32, 32,
    ]);
  });

  it("brings detail back only once past a limit by the margin", () => {
    expect(detailLevel(0.62, undefined)).toBe("full");
    expect(detailLevel(0.61, "full")).toBe("name");
    expect(detailLevel(0.63, "name")).toBe("name");
    expect(detailLevel(0.65, "name")).toBe("full");
    expect(detailLevel(0.19, "name")).toBe("block");
    expect(detailLevel(0.21, "block")).toBe("block");
    expect(detailLevel(0.23, "block")).toBe("name");
  });
});
