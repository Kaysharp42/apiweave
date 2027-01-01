import { describe, expect, it } from "vitest";
import { comparedConfigOf, rememberCompared } from "./comparedConfig";

describe("comparedConfig", () => {
  it("holds the config by the result object and forgets nothing else", () => {
    const result = { assertions: [] };
    const config = { assertions: [{ expectedValue: "Rose" }] };
    rememberCompared(result, config);
    expect(comparedConfigOf(result)).toBe(config);
    expect(comparedConfigOf({ assertions: [] })).toBeUndefined();
    expect(comparedConfigOf(null)).toBeUndefined();
  });
});
