import { describe, expect, it } from "vitest"
import { initialWindowTheme, storedWindowPreference } from "../window_theme"

describe("storedWindowPreference", () => {
  it("accepts the system preference and every theme the renderer can report", () => {
    for (const preference of [
      "system",
      "light",
      "dark",
      "oled",
      "mono",
      "catppuccin-frappe",
      "catppuccin-macchiato",
      "catppuccin-mocha",
    ] as const) {
      expect(storedWindowPreference(preference)).toBe(preference)
    }
  })

  it("treats a missing or unknown row as nothing stored", () => {
    // A downgrade or a hand-edited database must not put a bogus colour on the
    // window; the OS guess is the fallback.
    expect(storedWindowPreference(undefined)).toBeNull()
    expect(storedWindowPreference("")).toBeNull()
    expect(storedWindowPreference("sepia")).toBeNull()
    expect(storedWindowPreference("Catppuccin Mocha")).toBeNull()
  })
})

describe("initialWindowTheme", () => {
  it("opens in an explicit theme the window painted last run", () => {
    // The point of the stored row: a Mocha user's next launch must not flash
    // the OS light/dark ground before the renderer reports its theme.
    expect(initialWindowTheme("catppuccin-mocha", false)).toBe("catppuccin-mocha")
    expect(initialWindowTheme("oled", true)).toBe("oled")
    expect(initialWindowTheme("light", true)).toBe("light")
  })

  it("asks the OS on a system preference, even after it flipped while closed", () => {
    // The bug: last run resolved `system` to dark and the app stored dark's
    // ground; flipping the OS to light while the app was closed left that dark
    // ground on screen until the renderer's first chrome update. `system` must
    // re-ask the OS at window creation.
    expect(initialWindowTheme("system", true)).toBe("dark")
    expect(initialWindowTheme("system", false)).toBe("light")
  })

  it("falls back to the OS light/dark guess on a first run", () => {
    expect(initialWindowTheme(null, true)).toBe("dark")
    expect(initialWindowTheme(null, false)).toBe("light")
  })
})
