import type { ThemeId } from "@shared/types/ThemeId"
import type {
  WindowChromeRequest,
  WindowChromeState,
} from "@shared/types/WindowChromeState"
import { isThemeId, isThemePreference } from "@shared/constants/themeIds"

/**
 * The window's own colours, mirrored from the renderer's surface tokens per
 * theme: the page background (`--aw-surface`), the top row the native window
 * controls sit in (`--aw-surface-raised`) and its ink (`--aw-text-primary`).
 * Kept as literals because main cannot read a CSS variable, and a mismatch is
 * visible as a flash of the wrong colour while the window paints.
 * `window_chrome.test.ts` checks these against `base.css`.
 */
const WINDOW_COLORS = {
  light: { background: "#f2f2ef", titleBar: "#ffffff", symbols: "#17181a" },
  dark: { background: "#0c0d0f", titleBar: "#141618", symbols: "#eef0f2" },
  oled: { background: "#000000", titleBar: "#090909", symbols: "#f2f2f2" },
  mono: { background: "#0d0d0e", titleBar: "#161617", symbols: "#f1f1f3" },
  "catppuccin-frappe": {
    background: "#303446",
    titleBar: "#292c3c",
    symbols: "#c6d0f5",
  },
  "catppuccin-macchiato": {
    background: "#24273a",
    titleBar: "#1e2030",
    symbols: "#cad3f5",
  },
  "catppuccin-mocha": {
    background: "#1e1e2e",
    titleBar: "#181825",
    symbols: "#cdd6f4",
  },
} as const satisfies Record<ThemeId, { background: string; titleBar: string; symbols: string }>

/**
 * The renderer's dialog backdrop (the `Backdrop` atom): `bg-text-primary/40`
 * in light, `bg-surface-dark/80` in every dark-family theme. The native
 * controls are drawn above the page, so the backdrop cannot reach them; main
 * lays the same veil over their colours instead. Change both together.
 */
const LIGHT_BACKDROP = { color: "#17181a", opacity: 0.4 }
const DARK_BACKDROP_OPACITY = 0.8

/**
 * The height of the native controls overlay on Windows and Linux. It matches
 * the shell's shared top row (`--aw-top-row` in index.css), so the
 * min/max/close buttons float over the row that is already there — the tab
 * bar, page head or update banner — and never over an app control, without
 * adding a title-bar strip. Keep the two numbers in step.
 */
export const NATIVE_CONTROLS_HEIGHT = 36

export function windowColors(theme: ThemeId): (typeof WINDOW_COLORS)[ThemeId] {
  return WINDOW_COLORS[theme]
}

/** `veil` at `opacity` composited over `base`: both `#rrggbb`. */
function underVeil(base: string, veil: string, opacity: number): string {
  const channel = (hex: string, at: number): number => Number.parseInt(hex.slice(at, at + 2), 16)
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(veil, at) * opacity + channel(base, at) * (1 - opacity)))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`
}

/** The native controls' colours: the title bar's, under the backdrop while a dialog is open. */
export function overlayColors({ theme, dimmed }: WindowChromeState): {
  color: string
  symbolColor: string
} {
  const colors = windowColors(theme)
  if (!dimmed) return { color: colors.titleBar, symbolColor: colors.symbols }
  const veil =
    theme === "light"
      ? LIGHT_BACKDROP
      : { color: colors.background, opacity: DARK_BACKDROP_OPACITY }
  return {
    color: underVeil(colors.titleBar, veil.color, veil.opacity),
    symbolColor: underVeil(colors.symbols, veil.color, veil.opacity),
  }
}

/** The paintable part of a `window:applyChrome` request. */
export function isWindowChromeState(value: unknown): value is WindowChromeState {
  if (typeof value !== "object" || value === null) return false
  const { theme, dimmed } = value as Record<string, unknown>
  return isThemeId(theme) && typeof dimmed === "boolean"
}

/** What `window:applyChrome` accepts from the renderer. */
export function isWindowChromeRequest(
  value: unknown,
): value is WindowChromeRequest {
  if (!isWindowChromeState(value)) return false
  const { preference } = value as Record<string, unknown>
  return isThemePreference(preference)
}
