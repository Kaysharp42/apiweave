import { describe, expect, test } from "vitest";
import { JSON_EDITOR_THEME } from "./jsonEditorTheme";

/**
 * Every colour in the tree theme is a live theme token. A `-dark` name would
 * freeze one theme's palette into all seven, and daisyUI's
 * `--color-success`/`-info`/`-warning`/`-error` are not the app's status
 * hues — the same rules the token sweep enforces everywhere else.
 */
/** The colour-bearing values, skipping the type roles the theme also sets. */
function colorValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(colorValues);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) =>
      key === "fontFamily" ||
      key === "fontSize" ||
      key === "fontVariant" ||
      key === "fontWeight"
        ? []
        : colorValues(child),
    );
  }
  return [];
}

describe("JSON_EDITOR_THEME", () => {
  const values = colorValues(JSON_EDITOR_THEME.styles);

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
    expect(styles.null).toEqual({
      color: "var(--aw-method-patch)",
      fontVariant: "normal",
      fontWeight: "normal",
    });
  });

  test("uses the editor's type: mono at the editor size", () => {
    expect(JSON_EDITOR_THEME.styles.container).toMatchObject({
      fontFamily: "var(--font-mono)",
      fontSize: "14px",
    });
  });

  test("keeps null plain and brackets at regular weight", () => {
    expect(JSON_EDITOR_THEME.styles.null).toMatchObject({
      fontVariant: "normal",
      fontWeight: "normal",
    });
    expect(JSON_EDITOR_THEME.styles.bracket).toMatchObject({
      fontWeight: "normal",
    });
  });
});
