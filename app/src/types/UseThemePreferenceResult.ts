import type { ThemeId } from "@shared/types/ThemeId";
import type { ThemePreference } from "./ThemePreference";

/** The stored appearance preference and the theme it currently resolves to. */
export interface UseThemePreferenceResult {
  readonly themePreference: ThemePreference;
  readonly setThemePreference: (preference: ThemePreference) => void;
  /** The theme actually painted, with `system` already answered. */
  readonly theme: ThemeId;
  readonly darkMode: boolean;
}
