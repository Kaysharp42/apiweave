import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { editor } from "monaco-editor";
import { THEMES, tokenColor } from "../styles/__tests__/themeTokens";
import {
  MONACO_THEME,
  buildMonacoTheme,
  cssColorToHex,
  installMonacoTheme,
} from "./monacoTheme";

/**
 * The tokens the editor theme reads, as `getComputedStyle` resolves them on
 * `<html>`: `var()` chains and alpha scalars are already substituted, so a
 * quiet role arrives as `rgb(… / 0.82)`.
 */
const LIGHT_TOKENS: Record<string, string> = {
  "--aw-surface-raised": "rgb(255 255 255)",
  "--aw-surface-float": "#ffffff",
  "--aw-surface-overlay": "#ecece8",
  "--aw-well": "rgb(30 30 24 / 0.045)",
  "--aw-text-primary": "#17181a",
  "--aw-text-secondary": "rgb(30 30 24 / 0.82)",
  "--aw-text-muted": "rgb(30 30 24 / 0.55)",
  "--aw-border": "rgb(30 30 24 / 0.13)",
  "--aw-select": "#45484e",
  "--aw-primary": "#903e14",
  "--aw-scrollbar-thumb": "rgb(30 30 24 / 0.22)",
  "--aw-scrollbar-thumb-hover": "rgb(30 30 24 / 0.38)",
  "--aw-status-success": "#16803c",
  "--aw-status-error": "#c42b33",
  "--aw-status-warning": "#8a5a00",
  "--aw-status-info": "#0b6fa4",
  "--aw-method-get": "#16803c",
  "--aw-method-post": "#0b6fa4",
  "--aw-method-put": "#8a5a00",
  "--aw-method-patch": "#6d28d9",
  "--aw-method-head": "#0f766e",
  "--aw-method-delete": "#c42b33",
};

const DARK_TOKENS: Record<string, string> = {
  "--aw-surface-raised": "rgb(20 22 24)",
  "--aw-surface-float": "rgb(27 30 33)",
  "--aw-surface-overlay": "rgb(27 30 33)",
  "--aw-well": "rgb(0 0 0 / 0.26)",
  "--aw-text-primary": "#eef0f2",
  "--aw-text-secondary": "rgb(214 228 240 / 0.75)",
  "--aw-text-muted": "rgb(214 228 240 / 0.54)",
  "--aw-border": "rgb(214 228 240 / 0.11)",
  "--aw-select": "#d6e4f0",
  "--aw-primary": "#5dde89",
  "--aw-scrollbar-thumb": "rgb(214 228 240 / 0.22)",
  "--aw-scrollbar-thumb-hover": "rgb(214 228 240 / 0.38)",
  "--aw-status-success": "#5dde89",
  "--aw-status-error": "#ff6b6b",
  "--aw-status-warning": "#f2b84b",
  "--aw-status-info": "#67d8ff",
  "--aw-method-get": "#5dde89",
  "--aw-method-post": "#67d8ff",
  "--aw-method-put": "#f2b84b",
  "--aw-method-patch": "#a78bfa",
  "--aw-method-head": "#2dd4bf",
  "--aw-method-delete": "#ff6b6b",
};

function reader(tokens: Record<string, string>): (name: string) => string {
  return (name) => tokens[name] ?? "";
}

function ruleForeground(
  theme: editor.IStandaloneThemeData,
  token: string,
): string | undefined {
  return theme.rules.find((rule) => rule.token === token)?.foreground;
}

afterEach(() => {
  document.documentElement.classList.remove("dark");
  document.documentElement.removeAttribute("data-interface-theme");
});

describe("cssColorToHex", () => {
  test("keeps hex colours, expanding the short forms", () => {
    expect(cssColorToHex("#5dde89")).toBe("#5dde89");
    expect(cssColorToHex("#fff")).toBe("#ffffff");
    expect(cssColorToHex("#5dde8980")).toBe("#5dde8980");
  });

  test("reads space-separated rgb with and without alpha", () => {
    expect(cssColorToHex("rgb(30 30 24)")).toBe("#1e1e18");
    expect(cssColorToHex("rgb(30 30 24 / 0.13)")).toBe("#1e1e1821");
  });

  test("reads the legacy comma forms", () => {
    expect(cssColorToHex("rgba(255, 0, 0, 0.5)")).toBe("#ff000080");
    expect(cssColorToHex("rgb(20, 22, 24)")).toBe("#141618");
  });

  test("keeps a fully transparent colour transparent", () => {
    expect(cssColorToHex("transparent")).toBe("#00000000");
  });

  test("returns null rather than inventing a colour", () => {
    expect(cssColorToHex("")).toBeNull();
    expect(cssColorToHex("var(--aw-primary)")).toBeNull();
    expect(cssColorToHex("currentColor")).toBeNull();
    expect(cssColorToHex("rgb(1 2)")).toBeNull();
  });
});

describe("buildMonacoTheme", () => {
  test("light tokens produce the light base and an opaque well over the panel", () => {
    const theme = buildMonacoTheme(reader(LIGHT_TOKENS));

    expect(theme.base).toBe("vs");
    // 4.5% ink over white; opaque, so text contrast does not depend on the page.
    expect(theme.colors["editor.background"]).toBe("#f5f5f5");
    expect(theme.colors["editorGutter.background"]).toBe("#f5f5f5");
    expect(theme.colors["editor.foreground"]).toBe("#17181a");
    expect(theme.colors["editorCursor.foreground"]).toBe("#903e14");
    expect(theme.colors["editorLineNumber.foreground"]).toBe("#1e1e188c");
  });

  test("dark tokens produce the dark base and a dark well", () => {
    const theme = buildMonacoTheme(reader(DARK_TOKENS));

    expect(theme.base).toBe("vs-dark");
    // 26% shade over the panel (20, 22, 24).
    expect(theme.colors["editor.background"]).toBe("#0f1012");
    expect(theme.colors["editor.foreground"]).toBe("#eef0f2");
    expect(theme.colors["editorCursor.foreground"]).toBe("#5dde89");
  });

  test("selection and highlight roles keep their alpha", () => {
    const theme = buildMonacoTheme(reader(DARK_TOKENS));

    // #d6e4f0 at 30%: Monaco needs the alpha to let the text stay readable.
    expect(theme.colors["editor.selectionBackground"]).toBe("#d6e4f04d");
    expect(theme.colors["editor.inactiveSelectionBackground"]).toBe(
      "#d6e4f024",
    );
    expect(theme.colors["diffEditor.insertedTextBackground"]).toBe("#5dde8933");
  });

  test("syntax roles come from the status and method family", () => {
    const theme = buildMonacoTheme(reader(LIGHT_TOKENS));

    expect(ruleForeground(theme, "")).toBe("#17181a");
    expect(ruleForeground(theme, "comment")).toBe("#1e1e18d1");
    expect(ruleForeground(theme, "string")).toBe("#16803c");
    expect(ruleForeground(theme, "string.key.json")).toBe("#0b6fa4");
    expect(ruleForeground(theme, "number")).toBe("#8a5a00");
    expect(ruleForeground(theme, "keyword")).toBe("#6d28d9");
    expect(ruleForeground(theme, "keyword.json")).toBe("#6d28d9");
    expect(ruleForeground(theme, "tag")).toBe("#0f766e");
    expect(ruleForeground(theme, "attribute.name")).toBe("#0b6fa4");
    expect(theme.colors["editorBracketHighlight.foreground4"]).toBe("#6d28d9");
  });

  test("a missing token is left to the base theme instead of throwing", () => {
    const theme = buildMonacoTheme(() => "");

    expect(theme.base).toBe("vs");
    expect(theme.colors["editor.background"]).toBeUndefined();
    expect(theme.rules).toEqual([]);
  });

  test("every theme in base.css takes the base its palette calls for", () => {
    for (const theme of THEMES) {
      const read = (name: string): string => {
        try {
          const color = tokenColor(name.replace(/^--/, ""), theme);
          return `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`;
        } catch {
          // A token the CSS-file resolver cannot follow leaves the role unset,
          // which is enough for the base decision below.
          return "";
        }
      };

      expect(buildMonacoTheme(read).base).toBe(
        theme === "light" ? "vs" : "vs-dark",
      );
    }
  });

  test("every token the theme reads parses in all seven themes", () => {
    // Record what the builder asks for, then resolve each name from the real
    // stylesheet. The parser only accepts hex and `rgb()`/`rgba()`, so a token
    // written in a form Monaco cannot take would leave its role unset.
    const read: string[] = [];
    buildMonacoTheme((name) => {
      read.push(name);
      return "";
    });
    const tokens = [...new Set(read)];
    expect(tokens.length).toBeGreaterThan(20);

    for (const theme of THEMES) {
      for (const name of tokens) {
        const color = tokenColor(name.replace(/^--/, ""), theme);
        const literal = `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a})`;
        expect(cssColorToHex(literal), `${name} in ${theme}`).not.toBeNull();
      }
    }
  });
});

describe("installMonacoTheme", () => {
  test("defines the theme at once and again when the interface theme changes", async () => {
    const defineTheme = vi.fn();
    let tokens = DARK_TOKENS;
    document.documentElement.classList.add("dark");

    const dispose = installMonacoTheme(
      { editor: { defineTheme } },
      {
        root: document.documentElement,
        readToken: (name) => tokens[name] ?? "",
      },
    );

    expect(defineTheme).toHaveBeenCalledTimes(1);
    expect(defineTheme).toHaveBeenLastCalledWith(
      MONACO_THEME,
      expect.objectContaining({ base: "vs-dark" }),
    );

    // OLED, then Catppuccin: both stay on `.dark` and change only tokens.
    tokens = { ...DARK_TOKENS, "--aw-surface-raised": "rgb(9 9 9)" };
    document.documentElement.setAttribute("data-interface-theme", "oled");
    await Promise.resolve();
    expect(defineTheme).toHaveBeenCalledTimes(2);
    expect(defineTheme.mock.lastCall?.[1]).toMatchObject({
      colors: { "editor.background": "#070707" },
    });

    // A dark-to-light switch changes `.dark` as well as the palette.
    tokens = LIGHT_TOKENS;
    document.documentElement.classList.remove("dark");
    await Promise.resolve();
    expect(defineTheme).toHaveBeenCalledTimes(3);
    expect(defineTheme.mock.lastCall?.[1]).toMatchObject({
      base: "vs",
      colors: { "editor.background": "#f5f5f5" },
    });

    // The run choreography's tempo lands in `style`; it is not a theme change.
    document.documentElement.style.setProperty("--aw-run-fill", "400ms");
    await Promise.resolve();
    expect(defineTheme).toHaveBeenCalledTimes(3);
    document.documentElement.style.removeProperty("--aw-run-fill");

    dispose();
    document.documentElement.setAttribute("data-interface-theme", "mono");
    await Promise.resolve();
    expect(defineTheme).toHaveBeenCalledTimes(3);
  });

  test("uses a valid Monaco theme name", () => {
    expect(MONACO_THEME).toMatch(/^[a-z0-9-]+$/i);
    expect(["vs", "vs-dark", "hc-black", "hc-light"]).not.toContain(
      MONACO_THEME,
    );
  });
});

describe("Monaco call sites", () => {
  const SRC = join("src");

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      if (
        !/\.tsx?$/.test(entry.name) ||
        /\.(test|spec)\.tsx?$/.test(entry.name)
      ) {
        return [];
      }
      return [path];
    });
  }

  test("no editor picks a stock or conditional theme", () => {
    const files = sourceFiles(SRC);
    const callSites = files.filter((file) => {
      const content = readFileSync(file, "utf-8");
      return (
        content.includes("<MonacoEditor") ||
        content.includes("<MonacoDiffEditor")
      );
    });

    expect(callSites.length).toBeGreaterThan(0);

    const violations = callSites.filter((file) => {
      const content = readFileSync(file, "utf-8");
      return (
        !content.includes("theme={MONACO_THEME}") ||
        /theme=\{?["'](?:vs|vs-dark|light|dark)["']/.test(content) ||
        /theme=\{[^}]*\?/.test(content)
      );
    });

    expect(violations).toEqual([]);
  });

  test("nothing outside the theme module names a stock Monaco theme", () => {
    const files = sourceFiles(SRC);

    const violations = files.filter((file) => {
      if (file.endsWith("monacoTheme.ts")) return false;
      return /["']vs-dark["']/.test(readFileSync(file, "utf-8"));
    });

    expect(violations).toEqual([]);
  });
});
