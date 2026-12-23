/**
 * A theme the app can paint, after `system` has been answered by the OS: the
 * two base themes plus the five interface themes. Shared because main mirrors
 * each theme's surfaces onto the native window frame.
 */
export type ThemeId =
  | "light"
  | "dark"
  | "oled"
  | "mono"
  | "catppuccin-frappe"
  | "catppuccin-macchiato"
  | "catppuccin-mocha";
