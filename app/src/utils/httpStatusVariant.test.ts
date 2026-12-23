import { describe, expect, test } from "vitest";
import { httpStatusVariant } from "./httpStatusVariant";

/**
 * The status code badge (node output summary bar, response inspector): a 500
 * must never read as a success, and a redirect is neither.
 */
describe("httpStatusVariant", () => {
  test("colours each status class", () => {
    expect(httpStatusVariant(200)).toBe("success");
    expect(httpStatusVariant(204)).toBe("success");
    expect(httpStatusVariant(301)).toBe("secondary");
    expect(httpStatusVariant(404)).toBe("warning");
    expect(httpStatusVariant(500)).toBe("error");
    expect(httpStatusVariant(undefined)).toBe("secondary");
  });
});
