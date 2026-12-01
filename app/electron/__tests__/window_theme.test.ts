import { describe, expect, it } from "vitest"
import { initialWindowTheme, storedWindowTheme } from "../window_theme"

describe("storedWindowTheme", () => {
  it("accepts any theme the renderer can report", () => {
    for (const theme of [
      "light",
      "dark",
      "oled",
      "mono",
      "catppuccin-frappe",
      "catppuccin-macchiato",
      "catppuccin-mocha",
    ] as const) {
      expect(storedWindowTheme(theme)).toBe(theme)
    }
  })

  it("treats a missing or unknown row as nothing stored", () => {
    // A downgrade or a hand-edited database must not put a bogus colour on the
    // window; the OS guess is the fallback.
    expect(storedWindowTheme(undefined)).toBeNull()
    expect(storedWindowTheme("")).toBeNull()
    expect(storedWindowTheme("sepia")).toBeNull()
    expect(storedWindowTheme("Catppuccin Mocha")).toBeNull()
  })
})

describe("initialWindowTheme", () => {
  it("opens in the theme the window painted last run", () => {
    // The point of the stored row: a Mocha user's next launch must not flash
    // the OS light/dark ground before the renderer reports its theme.
    expect(initialWindowTheme("catppuccin-mocha", false)).toBe("catppuccin-mocha")
    expect(initialWindowTheme("oled", true)).toBe("oled")
    expect(initialWindowTheme("light", true)).toBe("light")
  })

  it("falls back to the OS light/dark guess on a first run", () => {
    expect(initialWindowTheme(null, true)).toBe("dark")
    expect(initialWindowTheme(null, false)).toBe("light")
  })
})
