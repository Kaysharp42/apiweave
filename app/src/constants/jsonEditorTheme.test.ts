import { describe, expect, test } from "vitest";
import { JSON_EDITOR_THEME } from "./jsonEditorTheme";

/**
 * Every colour in the tree theme is a live theme token. A `-dark` name would
 * freeze one theme's palette into all seven, and daisyUI's
 * `--color-success`/`-info`/`-warning`/`-error` are not the app's status
 * hues — the same rules the token sweep enforces everywhere else.
 */
function stringValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringValues);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(stringValues);
  }
  return [];
}

describe("JSON_EDITOR_THEME", () => {
  const values = stringValues(JSON_EDITOR_THEME);

  test("paints nothing but a live token or transparency", () => {
    for (const value of values) {
      expect(value === "transparent" || value.startsWith("var(--")).toBe(true);
    }
  });

  test("names no dark-only token", () => {
    for (const value of values) {
      expect(value).not.toMatch(/-dark\b/);
    }
  });

  test("uses the app's status tokens, not daisyUI's", () => {
    for (const value of values) {
      expect(value).not.toMatch(/--color-(success|info|warning|error)\b/);
    }
  });

  test("mirrors the Monaco JSON roles", () => {
    const styles = JSON_EDITOR_THEME.styles;
    expect(styles.property).toEqual({ color: "var(--aw-method-post)" });
    expect(styles.string).toEqual({ color: "var(--aw-status-success)" });
    expect(styles.number).toEqual({ color: "var(--aw-method-put)" });
    expect(styles.boolean).toEqual({ color: "var(--aw-method-patch)" });
    expect(styles.null).toEqual({ color: "var(--aw-method-patch)" });
  });
});
