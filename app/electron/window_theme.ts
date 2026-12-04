import type { ThemeId } from "@shared/types/ThemeId"
import type { ThemePreference } from "@shared/types/ThemePreference"
import { isThemeId } from "@shared/constants/themeIds"

/**
 * The `app_settings` row that remembers the appearance the window painted last
 * run.
 *
 * The renderer's preference lives in its localStorage, which main cannot read;
 * the renderer reports it alongside the resolved theme in `window:applyChrome`,
 * so main keeps its own copy. Storing the preference
 * rather than only the resolved theme is what lets a `system` user's next
 * launch follow the OS even when it flipped while the app was closed.
 */
export const WINDOW_THEME_SETTING = "window.theme"

/** The stored row as a preference, or null when nothing usable has been stored. */
export function storedWindowPreference(
  value: string | undefined,
): ThemePreference | null {
  if (value === "system") return value
  return isThemeId(value) ? value : null
}

/**
 * What a new window paints before the renderer has reported anything.
 *
 * An explicit theme opens in itself. `system` asks the OS at launch, because
 * the resolved theme saved last run is the old answer and the OS may have
 * flipped since. Nothing stored is a first run, which is also the OS guess.
 */
export function initialWindowTheme(
  saved: ThemePreference | null,
  osPrefersDark: boolean,
): ThemeId {
  if (saved === null || saved === "system") {
    return osPrefersDark ? "dark" : "light"
  }
  return saved
}
