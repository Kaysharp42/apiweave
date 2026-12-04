import type { Dispatch, SetStateAction } from "react";
import type { ThemePreference } from "./ThemePreference";

export interface AppContextType {
  /** Whether the resolved theme is a dark-family one (`light` is the only light). */
  readonly darkMode: boolean;
  readonly themePreference: ThemePreference;
  readonly setThemePreference: (preference: ThemePreference) => void;
  autoSaveEnabled: boolean;
  setAutoSaveEnabled: Dispatch<SetStateAction<boolean>>;
}
