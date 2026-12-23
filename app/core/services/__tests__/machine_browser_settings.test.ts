import { describe, expect, it } from "vitest"
import { machineBrowserSettings } from "../machine_browser_settings"

describe("machineBrowserSettings", () => {
  it("uses the preferred language and zone, canonicalized, with stable fallbacks", () => {
    expect(machineBrowserSettings(["fr-CA", "fr"], "fr", "Europe/Paris")).toEqual({ locale: "fr-CA", timezoneId: "Europe/Paris" })
    expect(machineBrowserSettings([], "fr", "europe/paris")).toEqual({ locale: "fr", timezoneId: "Europe/Paris" })
    expect(machineBrowserSettings([], "C", "Mars/Base")).toEqual({ locale: "en-US", timezoneId: "UTC" })
  })
})
