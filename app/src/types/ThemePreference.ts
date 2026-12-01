import type { ThemeId } from "@shared/types/ThemeId";

/**
 * Which appearance the user asked for: the OS light/dark setting, a base
 * theme, or one of the five interface themes.
 */
export type ThemePreference = "system" | ThemeId;
