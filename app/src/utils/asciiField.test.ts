import { describe, expect, test } from "vitest";
import {
  ASCII_BASE_ALPHA,
  ASCII_MAX_COLS,
  ASCII_MIN_COLS,
  ASCII_ROWS,
  SWEEP_TOTAL_MS,
  asciiColumnsFor,
  asciiRowAlpha,
  asciiRowSweep,
  buildAsciiRows,
} from "./asciiField";

const density = (text: string): number => text.replace(/ /g, "").length;

describe("buildAsciiRows", () => {
  test("is deterministic per seed and column count", () => {
    const a = buildAsciiRows(7, 80);
    expect(a).toHaveLength(ASCII_ROWS);
    // Memoised: the same inputs return the same rows.
    expect(buildAsciiRows(7, 80)).toBe(a);
    expect(buildAsciiRows(8, 80)).not.toEqual(a);
  });

  test("draws only ramp glyphs, right-trimmed, within the column count", () => {
    for (const row of buildAsciiRows(21, 64)) {
      expect(row.length).toBeLessThanOrEqual(64);
      expect(row).toMatch(/^[ .:\-=+*#%@]*$/);
      expect(row).not.toMatch(/\s$/);
    }
  });

  test("glows from the top-right corner", () => {
    const rows = buildAsciiRows(7, 104);
    const topRight = rows.slice(0, 8).map((row) => row.slice(80)).join("");
    const bottomLeft = rows.slice(32).map((row) => row.slice(0, 24)).join("");
    expect(density(topRight)).toBeGreaterThan(100);
    expect(density(bottomLeft)).toBe(0);
    // The densest glyphs sit in the core.
    expect(rows[0]).toMatch(/[#%@]/);
  });
});

describe("asciiColumnsFor", () => {
  test("covers 42% of the host within the field's bounds", () => {
    expect(asciiColumnsFor(1000, 6.6)).toBe(63);
    expect(asciiColumnsFor(100, 6.6)).toBe(ASCII_MIN_COLS);
    expect(asciiColumnsFor(5000, 6.6)).toBe(ASCII_MAX_COLS);
  });
});

describe("asciiRowAlpha", () => {
  test("holds the base alpha to the middle and fades to nothing at the bottom", () => {
    expect(asciiRowAlpha(0)).toBe(ASCII_BASE_ALPHA);
    expect(asciiRowAlpha(19)).toBe(ASCII_BASE_ALPHA);
    expect(asciiRowAlpha(30)).toBeLessThan(ASCII_BASE_ALPHA);
    expect(asciiRowAlpha(ASCII_ROWS - 1)).toBe(0);
  });
});

describe("asciiRowSweep", () => {
  test("lands the top row first and every row by the end of the sweep", () => {
    expect(asciiRowSweep(0, 0)).toBe(0);
    expect(asciiRowSweep(0, 100)).toBeGreaterThan(asciiRowSweep(39, 100));
    expect(asciiRowSweep(39, 100)).toBe(0);
    for (let row = 0; row < ASCII_ROWS; row += 1) {
      expect(asciiRowSweep(row, SWEEP_TOTAL_MS)).toBe(1);
    }
  });
});
