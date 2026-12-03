import type { ThemePreference, SelectOption, InterfaceTheme } from "../types";
import type { ThemeId } from "@shared/types/ThemeId";
import { THEME_IDS } from "@shared/constants/themeIds";
export { isThemePreference } from "@shared/constants/themeIds";

/**
 * The appearance picker's options, in the order they are offered: `system`
 * first because it is the default, then the two bases, then the five themes
 * layered over the dark block.
 */
export const THEME_ORDER: readonly ThemePreference[] = [
  "system",
  ...THEME_IDS,
] as const;

export const THEME_LABELS: Record<ThemePreference, string> = {
  system: "Follow system",
  light: "Light",
  dark: "Dark",
  oled: "OLED",
  mono: "Mono",
  "catppuccin-frappe": "Catppuccin Frappé",
  "catppuccin-macchiato": "Catppuccin Macchiato",
  "catppuccin-mocha": "Catppuccin Mocha",
};

export const THEME_OPTIONS: SelectOption[] = THEME_ORDER.map((value) => ({
  value,
  label: THEME_LABELS[value],
}));

/**
 * The five themes layered over the dark base, or null for the two bases.
 * `light` and `dark` are complete themes of their own, so they carry no
 * interface attribute on `<html>`.
 */
export function interfaceThemeFor(theme: ThemePreference): InterfaceTheme | null {
  return theme === "system" || theme === "light" || theme === "dark" ? null : theme;
}

/**
 * The attributes a subtree needs to paint `theme` on its own.
 *
 * The theme blocks in `styles/base.css` are plain attribute selectors, so an
 * element carrying them declares the whole palette for its descendants: the
 * preview tiles in Settings › Appearance show a theme whatever the page is
 * set to. Light is the base block; every other theme is the dark block, with
 * an interface theme layered over it when there is one.
 */
export function themeScopeAttributes(theme: ThemeId): {
  "data-theme": "apiweave" | "apiweave-dark";
  "data-interface-theme"?: InterfaceTheme;
} {
  const interfaceTheme = interfaceThemeFor(theme);
  if (interfaceTheme === null) {
    return { "data-theme": theme === "light" ? "apiweave" : "apiweave-dark" };
  }
  return {
    "data-theme": "apiweave-dark",
    "data-interface-theme": interfaceTheme,
  };
}
