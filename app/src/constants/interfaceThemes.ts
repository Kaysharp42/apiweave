import type { ThemePreference, SelectOption, InterfaceTheme } from "../types";
import { THEME_IDS } from "@shared/constants/themeIds";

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

export function isThemePreference(value: string | null): value is ThemePreference {
  return value !== null && (THEME_ORDER as readonly string[]).includes(value);
}

/**
 * The five themes layered over the dark base, or null for the two bases.
 * `light` and `dark` are complete themes of their own, so they carry no
 * interface attribute on `<html>`.
 */
export function interfaceThemeFor(theme: ThemePreference): InterfaceTheme | null {
  return theme === "system" || theme === "light" || theme === "dark" ? null : theme;
}
