import type { Theme } from "json-edit-react";
import { isMac } from "./keyboardShortcuts";

/**
 * Monaco's own default editor font size, which every editor in the app uses
 * because no call site sets `fontSize`: 12px on macOS, 14px elsewhere
 * (`EDITOR_FONT_DEFAULTS` in monaco-editor). The JSON tree matches the code
 * editor beside it, so it reads the same default rather than hard-coding 14.
 */
export function monacoDefaultFontSize(): string {
  return isMac() ? "12px" : "14px";
}

/**
 * The one `json-edit-react` palette, in every theme.
 *
 * The values are `--aw-*` custom properties resolved by the theme on
 * `<html>`, so the tree follows light, dark and the five interface themes
 * without a hook or an `isDarkMode` prop. The roles mirror the Monaco JSON
 * theme (`utils/monacoTheme.ts`): a key is the HTTP POST blue, a string is
 * success, a number is PUT, and booleans and null are PATCH, which makes the
 * tree and the editor read as one syntax.
 *
 * The container is transparent because the tree always sits in a well; the
 * input is a field on that well and keeps the token look, without a border.
 *
 * The type is the editor's: JetBrains Mono at Monaco's font size. The library's
 * own theme bolds `null` into small caps and bolds the brackets, so both are
 * reset to ordinary body weight — a value is a value, and a bracket is
 * punctuation.
 */
export const JSON_EDITOR_THEME: Theme = {
  styles: {
    container: {
      backgroundColor: "transparent",
      color: "var(--aw-text-primary)",
      fontFamily: "var(--font-mono)",
      fontSize: monacoDefaultFontSize(),
    },
    property: { color: "var(--aw-method-post)" },
    string: { color: "var(--aw-status-success)" },
    number: { color: "var(--aw-method-put)" },
    boolean: { color: "var(--aw-method-patch)" },
    null: {
      color: "var(--aw-method-patch)",
      fontVariant: "normal",
      fontWeight: "normal",
    },
    bracket: {
      color: "var(--color-text-secondary)",
      fontWeight: "normal",
    },
    itemCount: { color: "var(--color-text-muted)" },
    iconCollection: { color: "var(--color-text-secondary)" },
    input: {
      backgroundColor: "var(--aw-well)",
      color: "var(--aw-text-primary)",
    },
    inputHighlight: "var(--color-surface-hover)",
    error: { color: "var(--aw-status-error)" },
  },
};
