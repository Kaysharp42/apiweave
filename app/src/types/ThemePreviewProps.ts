import type { ThemePreference } from "./ThemePreference";

export interface ThemePreviewProps {
  /**
   * A named theme, or `system` for the split light/dark preview.
   */
  readonly theme: ThemePreference;
}
