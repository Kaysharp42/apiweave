import type { ThemeId } from "@shared/types/ThemeId"
import { isThemeId } from "@shared/constants/themeIds"

/**
 * The `app_settings` row that remembers the theme the window painted last run.
 *
 * The renderer's preference lives in its localStorage, which main cannot read;
 * the renderer reports the resolved theme through `window:applyChrome`, so
 * main keeps its own copy and a new window opens in it instead of flashing the
 * OS light/dark guess first.
 */
export const WINDOW_THEME_SETTING = "window.theme"

/** The stored row as a theme, or null when nothing usable has been stored. */
export function storedWindowTheme(value: string | undefined): ThemeId | null {
  return isThemeId(value) ? value : null
}

/**
 * What a new window paints before the renderer has reported anything: the
 * theme it painted last run, or the OS's light/dark guess on a first run.
 * A `system` preference is persisted as the theme it resolved to; if the OS
 * has flipped since, the renderer's first `applyChrome` corrects the window.
 */
export function initialWindowTheme(saved: ThemeId | null, osPrefersDark: boolean): ThemeId {
  return saved ?? (osPrefersDark ? "dark" : "light")
}
