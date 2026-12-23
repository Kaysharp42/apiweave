import { describe, expect, it } from "vitest"
import {
  isWindowChromeRequest,
  isWindowChromeState,
  overlayColors,
  windowColors,
} from "../window_chrome"
import { THEMES, tokenColor } from "../../src/styles/__tests__/themeTokens"

describe("overlayColors", () => {
  it("paints the controls in the title bar's colours when nothing dims the page", () => {
    expect(overlayColors({ theme: "dark", dimmed: false })).toEqual({
      color: "#141618",
      symbolColor: "#eef0f2",
    })
    expect(overlayColors({ theme: "light", dimmed: false })).toEqual({
      color: "#ffffff",
      symbolColor: "#17181a",
    })
    expect(overlayColors({ theme: "catppuccin-mocha", dimmed: false })).toEqual({
      color: "#181825",
      symbolColor: "#cdd6f4",
    })
  })

  // The controls are drawn above the page, where a dialog's backdrop cannot
  // reach: under a dialog they must take the colours the backdrop would give them.
  it("lays the dark backdrop (#0c0d0f at 80%) over them under a dialog", () => {
    expect(overlayColors({ theme: "dark", dimmed: true })).toEqual({
      color: "#0e0f11",
      symbolColor: "#393a3c",
    })
  })

  it("lays the light backdrop (#17181a at 40%) over them under a dialog", () => {
    expect(overlayColors({ theme: "light", dimmed: true })).toEqual({
      color: "#a2a3a3",
      // The symbols are the backdrop's own colour, so the veil leaves them be.
      symbolColor: "#17181a",
    })
  })

  // An interface theme's backdrop is its own page colour, not the dark base's.
  it("lays each interface theme's own ground over the controls", () => {
    expect(overlayColors({ theme: "catppuccin-frappe", dimmed: true })).toEqual({
      color: "#2f3244",
      symbolColor: "#4e5369",
    })
  })
})

describe("windowColors", () => {
  // The literals in `window_chrome.ts` are what main paints before the renderer
  // has painted anything; if they drift from `base.css` the window flashes a
  // colour from the wrong theme. Compare them to the real tokens instead of a
  // second hand-kept table.
  it("mirrors every theme's page, panel and ink from base.css", () => {
    const hex = (token: string, theme: (typeof THEMES)[number]): string => {
      const { r, g, b } = tokenColor(token, theme)
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`
    }
    for (const theme of THEMES) {
      expect(windowColors(theme), theme).toEqual({
        background: hex("aw-surface", theme),
        titleBar: hex("aw-surface-raised", theme),
        symbols: hex("aw-text-primary", theme),
      })
    }
  })
})

describe("isWindowChromeState", () => {
  it("accepts a known theme and the dimmed flag", () => {
    expect(isWindowChromeState({ theme: "dark", dimmed: false })).toBe(true)
    expect(isWindowChromeState({ theme: "catppuccin-macchiato", dimmed: true })).toBe(true)
    expect(isWindowChromeState(true)).toBe(false)
    expect(isWindowChromeState(null)).toBe(false)
    expect(isWindowChromeState({ theme: "dark" })).toBe(false)
    expect(isWindowChromeState({ dark: true, dimmed: false })).toBe(false)
    expect(isWindowChromeState({ theme: "sepia", dimmed: false })).toBe(false)
    expect(isWindowChromeState({ theme: "dark", dimmed: "yes" })).toBe(false)
  })
})

describe("isWindowChromeRequest", () => {
  it("accepts the resolved theme, the dimmed flag and the preference", () => {
    expect(
      isWindowChromeRequest({ theme: "dark", dimmed: false, preference: "system" }),
    ).toBe(true)
    expect(
      isWindowChromeRequest({
        theme: "light",
        dimmed: true,
        preference: "catppuccin-frappe",
      }),
    ).toBe(true)
  })

  it("rejects a request without a usable preference", () => {
    expect(isWindowChromeRequest({ theme: "dark", dimmed: false })).toBe(false)
    expect(
      isWindowChromeRequest({ theme: "dark", dimmed: false, preference: "sepia" }),
    ).toBe(false)
    expect(
      isWindowChromeRequest({ theme: "dark", dimmed: "no", preference: "system" }),
    ).toBe(false)
  })
})
