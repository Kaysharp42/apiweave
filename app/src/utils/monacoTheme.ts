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
  return functional?.[1] === undefined ? null : fromFunctional(functional[1]);
}

/** The inside of `rgb(…)` / `rgba(…)`: three channels, then an optional alpha. */
function fromFunctional(body: string): CssColor | null {
  const [channelsPart = "", slashAlpha] = body.split("/");
  const parts = channelsPart
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  const alpha = slashAlpha ?? (parts.length === 4 ? parts.pop() : undefined);
  if (parts.length !== 3) return null;
  return fromChannels(
    parts.map(Number),
    alpha === undefined ? 1 : Number(alpha.trim()),
  );
}

function fromChannels(channels: number[], alpha: number): CssColor | null {
  const [r, g, b] = channels;
  if (r === undefined || g === undefined || b === undefined) return null;
  if (![r, g, b, alpha].every(Number.isFinite)) return null;
  return {
    r: clampChannel(r),
    g: clampChannel(g),
    b: clampChannel(b),
    a: clampAlpha(alpha),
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

/*
 * Editor colour roles as space-separated rows, one per line. Rows are text
 * rather than call sites so a long run of near-identical roles stays a table.
 *
 * `ROLE_HEX`: `<monaco key> <token>`, the token's colour as is. Bracket pairs
 * are the one place a rainbow is useful: the method family has six
 * distinguishable hues that already belong to the palette. The suggest and
 * hover widgets are floats, and the context menu, find widget and list rows
 * inside them follow §4/§5.
 */
const ROLE_HEX = `
editor.foreground --aw-text-primary
editor.lineHighlightBackground --aw-surface-overlay
editorCursor.foreground --aw-primary
editorLineNumber.foreground --aw-text-muted
editorLineNumber.activeForeground --aw-text-secondary
editorIndentGuide.background1 --aw-border
editorIndentGuide.activeBackground1 --aw-text-muted
editorWhitespace.foreground --aw-border
editorError.foreground --aw-status-error
editorWarning.foreground --aw-status-warning
editorInfo.foreground --aw-status-info
editorHint.foreground --aw-text-muted
editorLink.activeForeground --aw-primary
focusBorder --aw-primary
editorBracketHighlight.foreground1 --aw-method-get
editorBracketHighlight.foreground2 --aw-method-post
editorBracketHighlight.foreground3 --aw-method-put
editorBracketHighlight.foreground4 --aw-method-patch
editorBracketHighlight.foreground5 --aw-method-head
editorBracketHighlight.foreground6 --aw-method-delete
editorWidget.background --aw-surface-float
editorWidget.border --aw-border
editorSuggestWidget.background --aw-surface-float
editorSuggestWidget.border --aw-border
editorSuggestWidget.foreground --aw-text-primary
editorSuggestWidget.highlightForeground --aw-primary
editorHoverWidget.background --aw-surface-float
editorHoverWidget.border --aw-border
editorHoverWidget.foreground --aw-text-primary
list.hoverBackground --aw-surface-overlay
list.activeSelectionForeground --aw-text-primary
list.inactiveSelectionForeground --aw-text-primary
list.highlightForeground --aw-primary
input.foreground --aw-text-primary
input.border --aw-border
inputOption.activeBorder --aw-primary
inputOption.activeForeground --aw-text-primary
menu.background --aw-surface-float
menu.foreground --aw-text-primary
menu.border --aw-border
menu.selectionBackground --aw-surface-overlay
menu.selectionForeground --aw-text-primary
menu.separatorBackground --aw-border
scrollbarSlider.background --aw-scrollbar-thumb
scrollbarSlider.hoverBackground --aw-scrollbar-thumb-hover
scrollbarSlider.activeBackground --aw-scrollbar-thumb-hover
diffEditor.border --aw-border
diffEditor.diagonalFill --aw-surface-overlay
diffEditorOverview.insertedForeground --aw-status-success
diffEditorOverview.removedForeground --aw-status-error
`;

/*
 * `ROLE_TINT`: `<monaco key> <token> <alpha>`. Selection, find and word
 * highlights all step off the neutral selection ink; only a located find match
 * borrows the warning amber. The diff view (MergeCompare) wants its inserted
 * and removed tints translucent so Monaco's own underlines stay visible; at 7%
 * a removed line was invisible on the dark grounds (1.08:1).
 */
const ROLE_TINT = `
editorBracketMatch.background --aw-select 0.16
editorBracketMatch.border --aw-select 0.5
editor.selectionBackground --aw-select 0.3
editor.inactiveSelectionBackground --aw-select 0.14
editor.selectionHighlightBackground --aw-select 0.18
editor.wordHighlightBackground --aw-select 0.14
editor.wordHighlightStrongBackground --aw-select 0.22
editor.findMatchBackground --aw-status-warning 0.35
editor.findMatchHighlightBackground --aw-status-warning 0.16
editor.findRangeHighlightBackground --aw-select 0.1
editor.rangeHighlightBackground --aw-select 0.08
editorSuggestWidget.selectedBackground --aw-select 0.22
list.focusBackground --aw-select 0.2
list.activeSelectionBackground --aw-select 0.24
list.inactiveSelectionBackground --aw-select 0.16
inputOption.activeBackground --aw-select 0.22
diffEditor.insertedTextBackground --aw-status-success 0.2
diffEditor.removedTextBackground --aw-status-error 0.2
diffEditor.insertedLineBackground --aw-status-success 0.1
diffEditor.removedLineBackground --aw-status-error 0.1
`;

/** Roles that are always fully transparent. */
const ROLE_TRANSPARENT = [
  "editor.lineHighlightBorder",
  "editor.selectionHighlightBorder",
  "editorOverviewRuler.border",
  "scrollbar.shadow",
];

/** Roles that take the editor's ground, opaque, rather than a token. */
const ROLE_GROUND = [
  "editor.background",
  "editorGutter.background",
  "minimap.background",
];

/*
 * Syntax roles, `<token name> <token>`. No italic or bold: the product's type
 * rule is weight, not slant, and a code block is ordinary body copy in a mono
 * face (§3). Hues are spread across the status and method family so no two
 * roles collide — in dark the accent and success are the same green, so
 * keywords take the violet instead of the accent. A comment is content someone
 * wrote to be read, and muted ink is "never content" (§2: under 4.5:1 in light
 * and Frappé), so comments take the secondary ink. A JSON key takes the blue,
 * not the teal: teal sits next to the success green in light and Mono, and
 * keys and values then read as one.
 */
const SYNTAX_RULES = `
invalid --aw-status-error
comment --aw-text-secondary
comment.doc --aw-text-secondary
string --aw-status-success
string.key.json --aw-method-post
string.value.json --aw-status-success
string.invalid --aw-status-error
string.escape --aw-status-warning
number --aw-method-put
keyword --aw-method-patch
keyword.json --aw-method-patch
constant --aw-method-patch
type --aw-method-head
type.identifier --aw-method-head
tag --aw-method-head
metatag --aw-text-secondary
attribute.name --aw-status-info
attribute.value --aw-status-success
operator --aw-text-secondary
delimiter --aw-text-secondary
`;

/** The rows of a table: up to three space-separated fields per line. */
function rows(table: string): (readonly [string, string, string])[] {
  return table
    .trim()
    .split("\n")
    .map((line) => {
      const [first = "", second = "", third = ""] = line.trim().split(/\s+/);
      return [first, second, third] as const;
    });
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

  for (const key of ROLE_GROUND) set(key, backgroundHex);
  for (const [key, token] of rows(ROLE_HEX)) set(key, hex(token));
  for (const [key, token, alpha] of rows(ROLE_TINT)) {
    set(key, tinted(token, Number(alpha)));
  }
  for (const key of ROLE_TRANSPARENT) set(key, "#00000000");
  set(
    "input.background",
    fieldOnFloat === null ? undefined : toHex(fieldOnFloat),
  );

  const rules: editor.ITokenThemeRule[] = [];
  const rule = (token: string, foreground: string | undefined): void => {
    if (foreground !== undefined) rules.push({ token, foreground });
  };
  rule("", hex("--aw-text-primary"));
  for (const [name, token] of rows(SYNTAX_RULES)) rule(name, hex(token));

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
