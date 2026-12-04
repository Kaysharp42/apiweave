import { useCallback, useState } from "react";
import type { ThemeId } from "@shared/types/ThemeId";
import type { ThemePreference, UseThemePreferenceResult } from "../types";
import { isThemePreference } from "../constants/interfaceThemes";
import { getStoredValue, setStoredValue } from "../utils/storedValue";
import { useMediaQuery } from "./useMediaQuery";

const THEME_PREFERENCE_KEY = "themePreference";
const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

function readThemePreference(): ThemePreference {
  try {
    const stored = getStoredValue(THEME_PREFERENCE_KEY);
    return isThemePreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

/**
 * The one rule that turns a preference and the OS setting into a theme.
 *
 * Only `system` asks the OS; `light` is the only light theme, so every other
 * preference resolves dark — that is what keeps `.dark` on for the five
 * interface themes (invariant 12). The rules are mirrored in the pre-paint
 * script in `index.html`, which has to run before this module loads.
 */
export function resolveTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): ThemeId {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

export function resolveDarkMode(
  preference: ThemePreference,
  prefersDark: boolean,
): boolean {
  return resolveTheme(preference, prefersDark) !== "light";
}

/**
 * The appearance preference, kept live against the OS setting.
 *
 * `system` is the stored value and the default, so a fresh install follows the
 * desktop. The `matchMedia` listener stays attached for every preference
 * because switching back to `system` must take effect without a remount; the
 * resolved theme only reads it while the preference is `system`.
 */
export function useThemePreference(): UseThemePreferenceResult {
  const [themePreference, setPreference] =
    useState<ThemePreference>(readThemePreference);
  const prefersDark = useMediaQuery(DARK_SCHEME_QUERY);

  const setThemePreference = useCallback((next: ThemePreference) => {
    setPreference(next);
    try {
      setStoredValue(THEME_PREFERENCE_KEY, next);
    } catch {
      // A locked-down or full storage must not stop the preference applying
      // for this session.
    }
  }, []);

  const theme = resolveTheme(themePreference, prefersDark);

  return {
    themePreference,
    setThemePreference,
    theme,
    darkMode: theme !== "light",
  };
}
