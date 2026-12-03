import { test } from "vitest";
import assert from "node:assert/strict";
import { formatNodeOutputDuration } from "./nodeOutputStatus.ts";

test("formatNodeOutputDuration formats milliseconds and seconds", () => {
  assert.equal(formatNodeOutputDuration(350), "350ms");
  assert.equal(formatNodeOutputDuration(1250), "1.25s");
});

test("formatNodeOutputDuration returns null for invalid duration values", () => {
  assert.equal(formatNodeOutputDuration(undefined), null);
  assert.equal(formatNodeOutputDuration("abc" as never), null);
});
