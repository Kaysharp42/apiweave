import type { ThemeId } from "@shared/types/ThemeId";

/** A theme that only exists as an interface theme over the dark base. */
export type InterfaceTheme = Exclude<ThemeId, "light" | "dark">;
