import { describe, expect, it } from "vitest";
import { THEME_IDS } from "@shared/constants/themeIds";
import { interfaceThemeFor, themeScopeAttributes } from "./interfaceThemes";

/**
 * The gallery paints each tile by putting the theme's attributes on the tile
 * subtree (see `ThemePreview`), so these attributes are the thing that makes a
 * tile independent of the page.
 */
describe("themeScopeAttributes", () => {
  it("scopes light on the base block, with no interface attribute", () => {
    expect(themeScopeAttributes("light")).toEqual({ "data-theme": "apiweave" });
  });

  it("scopes dark on the dark block, with no interface attribute", () => {
    expect(themeScopeAttributes("dark")).toEqual({
      "data-theme": "apiweave-dark",
    });
  });

  it("layers every interface theme over the dark block", () => {
    const interfaceThemes = THEME_IDS.filter(
      (theme) => theme !== "light" && theme !== "dark",
    );

    expect(interfaceThemes).toHaveLength(5);
    for (const theme of interfaceThemes) {
      expect(themeScopeAttributes(theme)).toEqual({
        "data-theme": "apiweave-dark",
        "data-interface-theme": theme,
      });
    }
  });

  it("agrees with interfaceThemeFor", () => {
    for (const theme of THEME_IDS) {
      const attributes = themeScopeAttributes(theme);
      expect(attributes["data-interface-theme"] ?? null).toBe(
        interfaceThemeFor(theme),
      );
    }
  });
});
