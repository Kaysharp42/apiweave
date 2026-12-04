import type { ThemePreference } from "./ThemePreference";

export interface ThemeGalleryProps {
  /** The stored preference; a named theme is in force, `system` follows the OS. */
  readonly value: ThemePreference;
  readonly onChange: (next: ThemePreference) => void;
  /** True for a dark-family theme; the system tile names it. */
  readonly darkMode: boolean;
}
