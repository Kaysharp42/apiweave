import type { WindowChromeState } from "@shared/types/WindowChromeState"

/**
 * The window's own colours, mirrored from the renderer's surface tokens: the
 * page background (`--aw-surface`) and the top row the native window controls
 * sit in (`--aw-surface-raised` / `--aw-text-primary`). Kept as
 * literals because
 * main cannot read a CSS variable, and a mismatch is visible as a flash of the
 * wrong colour while the window paints.
 */
const WINDOW_COLORS = {
  dark: { background: "#0c0d0f", titleBar: "#141618", symbols: "#eef0f2" },
  light: { background: "#f2f2ef", titleBar: "#ffffff", symbols: "#17181a" },
} as const

/**
 * The renderer's dialog backdrop (the `Backdrop` atom): `bg-text-primary/40`
 * in light, `dark:bg-surface-dark/80` in dark. The native controls are drawn
 * above the page, so the backdrop cannot reach them; main lays the same veil
 * over their colours instead. Change both together.
 */
const BACKDROP = {
  dark: { color: "#0c0d0f", opacity: 0.8 },
  light: { color: "#17181a", opacity: 0.4 },
} as const

/**
 * The height of the native controls overlay on Windows and Linux. It matches
 * the shell's shared top row (`--aw-top-row` in index.css), so the
 * min/max/close buttons float over the row that is already there — the tab
 * bar, page head or update banner — and never over an app control, without
 * adding a title-bar strip. Keep the two numbers in step.
 */
export const NATIVE_CONTROLS_HEIGHT = 36

export function windowColors(dark: boolean): (typeof WINDOW_COLORS)[keyof typeof WINDOW_COLORS] {
  return dark ? WINDOW_COLORS.dark : WINDOW_COLORS.light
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
export function overlayColors({ dark, dimmed }: WindowChromeState): {
  color: string
  symbolColor: string
} {
  const colors = windowColors(dark)
  if (!dimmed) return { color: colors.titleBar, symbolColor: colors.symbols }
  const veil = dark ? BACKDROP.dark : BACKDROP.light
  return {
    color: underVeil(colors.titleBar, veil.color, veil.opacity),
    symbolColor: underVeil(colors.symbols, veil.color, veil.opacity),
  }
}

/** What `window:applyChrome` accepts from the renderer. */
export function isWindowChromeState(value: unknown): value is WindowChromeState {
  if (typeof value !== "object" || value === null) return false
  const { dark, dimmed } = value as Record<string, unknown>
  return typeof dark === "boolean" && typeof dimmed === "boolean"
}
