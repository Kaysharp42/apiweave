import type { editor } from "monaco-editor";
import type { CssColor, MonacoThemeTarget } from "../types";

/**
 * The one Monaco theme.
 *
 * Monaco ships `vs` and `vs-dark`; both are neutral grey palettes that know
 * nothing about this app's surfaces or its seven themes, so an editor
 * embedded in a Catppuccin panel read as a grey hole. Instead of picking a
 * stock theme at each call site, this module builds the editor's palette from
 * the live `--aw-*` tokens and re-applies it whenever `<html>` carries a
 * different theme.
 *
 * The caret is the accent. Monaco paints an overview-ruler cursor from
 * `editorCursor.foreground` at every editor's top-right, where an accent mark
 * reads as a decoration; `config/monaco.ts` turns that ruler cursor off for
 * every editor, which lets the caret be the accent without the mark. Selection
 * stays on the neutral `--aw-select`, as it does everywhere else in the
 * chrome.
 */

/** Monaco requires `/^[a-z0-9-]+$/i`; a name of our own keeps it out of `vs`. */
export const MONACO_THEME = "apiweave";

/**
 * What `App.tsx` writes on `<html>` for a theme: the dark class, the daisyUI
 * theme and the interface theme. `data-interface-theme` is in the list because
 * the dark-family themes share `.dark` and change only the palette. `style` is
 * deliberately not: no theme writes inline styles on `<html>`, but the run
 * choreography sets its tempo property there on every run, and each
 * redefinition repaints every open editor.
 */
export const MONACO_THEME_ATTRIBUTES = [
  "class",
  "data-theme",
  "data-interface-theme",
] as const;

const HEX_COLOR = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTIONAL_COLOR = /^rgba?\(([^)]*)\)$/i;

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

function clampAlpha(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function fromHex(digits: string): CssColor | null {
  const expanded =
    digits.length <= 4
      ? digits
          .split("")
          .map((digit) => digit + digit)
          .join("")
      : digits;
  return {
    r: parseInt(expanded.slice(0, 2), 16),
    g: parseInt(expanded.slice(2, 4), 16),
    b: parseInt(expanded.slice(4, 6), 16),
    a: expanded.length === 8 ? parseInt(expanded.slice(6, 8), 16) / 255 : 1,
  };
}

/**
 * Parse the functional forms the tokens use — `rgb(30 30 24)`,
 * `rgb(30 30 24 / 0.13)`, `rgba(30, 30, 24, 0.13)` — plus hex and
 * `transparent`. Returns null for anything else (channel percentages, named
 * colours, unresolved `var(…)`), so a caller can leave that role to the base
 * theme instead of writing an invalid colour.
 */
function parseColor(value: string): CssColor | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

  const hex = trimmed.match(HEX_COLOR);
  if (hex?.[1] !== undefined) return fromHex(hex[1]);

  const functional = trimmed.match(FUNCTIONAL_COLOR);
  if (functional?.[1] === undefined) return null;

  const [channelsPart, slashAlpha] = functional[1].split("/");
  const channels = (channelsPart ?? "")
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  let alpha = slashAlpha;
  if (alpha === undefined && channels.length === 4) alpha = channels.pop();
  if (channels.length !== 3) return null;

  const [r, g, b] = channels.map(Number);
  if (r === undefined || g === undefined || b === undefined) return null;
  if (![r, g, b].every(Number.isFinite)) return null;

  const parsedAlpha = alpha === undefined ? 1 : Number(alpha.trim());
  if (!Number.isFinite(parsedAlpha)) return null;

  return {
    r: clampChannel(r),
    g: clampChannel(g),
    b: clampChannel(b),
    a: clampAlpha(parsedAlpha),
  };
}

function toHex(color: CssColor): string {
  const pair = (channel: number): string =>
    clampChannel(channel).toString(16).padStart(2, "0");
  const alpha = clampAlpha(color.a);
  const alphaPair = alpha < 1 ? pair(alpha * 255) : "";
  return `#${pair(color.r)}${pair(color.g)}${pair(color.b)}${alphaPair}`;
}

/** A CSS colour as Monaco takes it: `#rrggbb`, or `#rrggbbaa` when translucent. */
export function cssColorToHex(value: string): string | null {
  const color = parseColor(value);
  return color === null ? null : toHex(color);
}

/** `foreground` composited over `background`; the result is opaque. */
function over(foreground: CssColor, background: CssColor): CssColor {
  const a = foreground.a;
  return {
    r: clampChannel(foreground.r * a + background.r * (1 - a)),
    g: clampChannel(foreground.g * a + background.g * (1 - a)),
    b: clampChannel(foreground.b * a + background.b * (1 - a)),
    a: clampAlpha(background.a + a * (1 - background.a)),
  };
}

function withAlpha(color: CssColor, alpha: number): string {
  return toHex({ ...color, a: clampAlpha(alpha) });
}

function relativeLuminance({ r, g, b }: CssColor): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/**
 * Build the theme from token values.
 *
 * `readToken` returns a raw `--aw-*` value (in the app: the computed custom
 * property on `<html>`, which resolves `var()` and the alpha scalars, so a
 * quiet role arrives as `rgb(214 228 240 / 0.11)`). Syntax roles reuse the
 * status and HTTP-method family — the design has no code-specific palette,
 * and `DESIGN.md` §2 keeps saturated colour for exactly those roles.
 *
 * The editor's ground is the field well over the panel it sits on: the same
 * material `atoms/fieldClasses.ts` gives every text field. An opaque ground
 * is required, because translucent token alphas would otherwise let the page
 * show through and change the contrast of the text over them.
 */
export function buildMonacoTheme(
  readToken: (name: string) => string,
): editor.IStandaloneThemeData {
  const color = (token: string): CssColor | null =>
    parseColor(readToken(token));
  const hex = (token: string): string | undefined => {
    const value = color(token);
    return value === null ? undefined : toHex(value);
  };
  const tinted = (token: string, alpha: number): string | undefined => {
    const value = color(token);
    return value === null ? undefined : withAlpha(value, alpha);
  };

  const panel = color("--aw-surface-raised");
  const well = color("--aw-well");
  const float = color("--aw-surface-float");
  const background =
    panel === null ? null : well === null ? panel : over(well, panel);
  const backgroundHex = background === null ? undefined : toHex(background);
  const fieldOnFloat =
    float === null ? null : well === null ? float : over(well, float);

  const colors: editor.IStandaloneThemeData["colors"] = {};
  const set = (key: string, value: string | undefined): void => {
    if (value !== undefined) colors[key] = value;
  };

  // Ground and ink.
  set("editor.background", backgroundHex);
  set("editorGutter.background", backgroundHex);
  set("minimap.background", backgroundHex);
  set("editor.foreground", hex("--aw-text-primary"));
  set("editor.lineHighlightBackground", hex("--aw-surface-overlay"));
  set("editor.lineHighlightBorder", "#00000000");
  set("editorCursor.foreground", hex("--aw-primary"));
  set("editorLineNumber.foreground", hex("--aw-text-muted"));
  set("editorLineNumber.activeForeground", hex("--aw-text-secondary"));
  set("editorIndentGuide.background1", hex("--aw-border"));
  set("editorIndentGuide.activeBackground1", hex("--aw-text-muted"));
  set("editorWhitespace.foreground", hex("--aw-border"));
  set("editorBracketMatch.background", tinted("--aw-select", 0.16));
  set("editorBracketMatch.border", tinted("--aw-select", 0.5));

  // Selection, find and word highlights all step off the neutral selection
  // ink; only a located find match borrows the warning amber.
  set("editor.selectionBackground", tinted("--aw-select", 0.3));
  set("editor.inactiveSelectionBackground", tinted("--aw-select", 0.14));
  set("editor.selectionHighlightBackground", tinted("--aw-select", 0.18));
  set("editor.selectionHighlightBorder", "#00000000");
  set("editor.wordHighlightBackground", tinted("--aw-select", 0.14));
  set("editor.wordHighlightStrongBackground", tinted("--aw-select", 0.22));
  set("editor.findMatchBackground", tinted("--aw-status-warning", 0.35));
  set(
    "editor.findMatchHighlightBackground",
    tinted("--aw-status-warning", 0.16),
  );
  set("editor.findRangeHighlightBackground", tinted("--aw-select", 0.1));
  set("editor.rangeHighlightBackground", tinted("--aw-select", 0.08));

  // Diagnostics and links.
  set("editorError.foreground", hex("--aw-status-error"));
  set("editorWarning.foreground", hex("--aw-status-warning"));
  set("editorInfo.foreground", hex("--aw-status-info"));
  set("editorHint.foreground", hex("--aw-text-muted"));
  set("editorLink.activeForeground", hex("--aw-primary"));
  set("editorOverviewRuler.border", "#00000000");
  set("focusBorder", hex("--aw-primary"));

  // Bracket-pair colourisation, the one place a rainbow is useful: the method
  // family has six distinguishable hues that already belong to the palette.
  set("editorBracketHighlight.foreground1", hex("--aw-method-get"));
  set("editorBracketHighlight.foreground2", hex("--aw-method-post"));
  set("editorBracketHighlight.foreground3", hex("--aw-method-put"));
  set("editorBracketHighlight.foreground4", hex("--aw-method-patch"));
  set("editorBracketHighlight.foreground5", hex("--aw-method-head"));
  set("editorBracketHighlight.foreground6", hex("--aw-method-delete"));

  // Floating editor chrome: the suggest and hover widgets are floats, and the
  // context menu, find widget and list rows inside them follow §4/§5.
  set("editorWidget.background", hex("--aw-surface-float"));
  set("editorWidget.border", hex("--aw-border"));
  set("editorSuggestWidget.background", hex("--aw-surface-float"));
  set("editorSuggestWidget.border", hex("--aw-border"));
  set("editorSuggestWidget.foreground", hex("--aw-text-primary"));
  set("editorSuggestWidget.selectedBackground", tinted("--aw-select", 0.22));
  set("editorSuggestWidget.highlightForeground", hex("--aw-primary"));
  set("editorHoverWidget.background", hex("--aw-surface-float"));
  set("editorHoverWidget.border", hex("--aw-border"));
  set("editorHoverWidget.foreground", hex("--aw-text-primary"));
  set("list.hoverBackground", hex("--aw-surface-overlay"));
  set("list.focusBackground", tinted("--aw-select", 0.2));
  set("list.activeSelectionBackground", tinted("--aw-select", 0.24));
  set("list.activeSelectionForeground", hex("--aw-text-primary"));
  set("list.inactiveSelectionBackground", tinted("--aw-select", 0.16));
  set("list.inactiveSelectionForeground", hex("--aw-text-primary"));
  set("list.highlightForeground", hex("--aw-primary"));
  set(
    "input.background",
    fieldOnFloat === null ? undefined : toHex(fieldOnFloat),
  );
  set("input.foreground", hex("--aw-text-primary"));
  set("input.border", hex("--aw-border"));
  set("inputOption.activeBackground", tinted("--aw-select", 0.22));
  set("inputOption.activeBorder", hex("--aw-primary"));
  set("inputOption.activeForeground", hex("--aw-text-primary"));
  set("menu.background", hex("--aw-surface-float"));
  set("menu.foreground", hex("--aw-text-primary"));
  set("menu.border", hex("--aw-border"));
  set("menu.selectionBackground", hex("--aw-surface-overlay"));
  set("menu.selectionForeground", hex("--aw-text-primary"));
  set("menu.separatorBackground", hex("--aw-border"));

  set("scrollbar.shadow", "#00000000");
  set("scrollbarSlider.background", hex("--aw-scrollbar-thumb"));
  set("scrollbarSlider.hoverBackground", hex("--aw-scrollbar-thumb-hover"));
  set("scrollbarSlider.activeBackground", hex("--aw-scrollbar-thumb-hover"));

  // The diff view (MergeCompare): inserted/removed tint in the status hues.
  // Monaco wants these translucent so its own underlines stay visible.
  set("diffEditor.border", hex("--aw-border"));
  // At 7% a removed line was invisible on the dark grounds (1.08:1).
  set("diffEditor.insertedTextBackground", tinted("--aw-status-success", 0.2));
  set("diffEditor.removedTextBackground", tinted("--aw-status-error", 0.2));
  set("diffEditor.insertedLineBackground", tinted("--aw-status-success", 0.1));
  set("diffEditor.removedLineBackground", tinted("--aw-status-error", 0.1));
  set("diffEditor.diagonalFill", hex("--aw-surface-overlay"));
  set("diffEditorOverview.insertedForeground", hex("--aw-status-success"));
  set("diffEditorOverview.removedForeground", hex("--aw-status-error"));

  // Syntax roles. No italic or bold: the product's type rule is weight, not
  // slant, and a code block is ordinary body copy in a mono face (§3). Hues
  // are spread across the status and method family so no two roles collide —
  // in dark the accent and success are the same green, so keywords take the
  // violet instead of the accent.
  const rules: editor.ITokenThemeRule[] = [];
  const rule = (token: string, foreground: string | undefined): void => {
    if (foreground !== undefined) rules.push({ token, foreground });
  };
  rule("", hex("--aw-text-primary"));
  rule("invalid", hex("--aw-status-error"));
  // A comment is content someone wrote to be read, and muted ink is "never
  // content" (§2: under 4.5:1 in light and Frappé), so comments take the
  // secondary ink. A JSON key takes the blue, not the teal: teal sits next to
  // the success green in light and Mono, and keys and values then read as one.
  rule("comment", hex("--aw-text-secondary"));
  rule("comment.doc", hex("--aw-text-secondary"));
  rule("string", hex("--aw-status-success"));
  rule("string.key.json", hex("--aw-method-post"));
  rule("string.value.json", hex("--aw-status-success"));
  rule("string.invalid", hex("--aw-status-error"));
  rule("string.escape", hex("--aw-status-warning"));
  rule("number", hex("--aw-method-put"));
  rule("keyword", hex("--aw-method-patch"));
  rule("keyword.json", hex("--aw-method-patch"));
  rule("constant", hex("--aw-method-patch"));
  rule("type", hex("--aw-method-head"));
  rule("type.identifier", hex("--aw-method-head"));
  rule("tag", hex("--aw-method-head"));
  rule("metatag", hex("--aw-text-secondary"));
  rule("attribute.name", hex("--aw-status-info"));
  rule("attribute.value", hex("--aw-status-success"));
  rule("operator", hex("--aw-text-secondary"));
  rule("delimiter", hex("--aw-text-secondary"));

  // The base decides what an unlisted role, and every widget not named above,
  // falls back to. The ground says which family it is: light is the only light
  // palette, and reading it from the colour keeps this working if another one
  // ever ships.
  const base: editor.IStandaloneThemeData["base"] =
    background === null || relativeLuminance(background) > 0.5
      ? "vs"
      : "vs-dark";

  return { base, inherit: true, rules, colors };
}

/**
 * Define the theme on the bundled Monaco and keep it in step with the theme
 * attributes on `<html>`. `defineTheme` re-applies a theme of the same name to
 * open editors, so a redefinition is enough — no editor needs to know.
 *
 * Call once, from `config/monaco.ts`, before the first editor mounts. The
 * returned disposer is for tests; at module scope there is nothing to undo.
 */
export function installMonacoTheme(
  monaco: MonacoThemeTarget,
  options: {
    readonly root?: HTMLElement;
    readonly readToken?: (name: string) => string;
  } = {},
): () => void {
  const root = options.root ?? document.documentElement;

  const apply = (): void => {
    // One live declaration per application: `buildMonacoTheme` reads ~35
    // tokens, and `getComputedStyle` forces a style resolution each call.
    const style = getComputedStyle(root);
    const readToken =
      options.readToken ??
      ((name: string): string => style.getPropertyValue(name));
    monaco.editor.defineTheme(MONACO_THEME, buildMonacoTheme(readToken));
  };
  apply();

  if (typeof MutationObserver === "undefined") return () => undefined;
  const observer = new MutationObserver(apply);
  observer.observe(root, {
    attributes: true,
    attributeFilter: [...MONACO_THEME_ATTRIBUTES],
  });
  return () => observer.disconnect();
}
