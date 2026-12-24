import { describe, expect, it } from "vitest"
import type { BrowserSettingsSource } from "../../types/BrowserSettingsSource"
import { resolveWorkflowBrowser } from "../resolve_workflow_browser"

const source = (name: string, browser?: BrowserSettingsSource["browser"]): BrowserSettingsSource => ({
  name,
  ...(browser !== undefined ? { browser } : {}),
})

describe("resolveWorkflowBrowser", () => {
  it("lets the root win per field and fills the other from the called workflows", () => {
    expect(resolveWorkflowBrowser(
      source("Root", { locale: "fr-FR" }),
      [source("Login", { locale: "en-US", timezoneId: "Europe/Paris" })],
    )).toEqual({ kind: "settings", settings: { locale: "fr-FR", timezoneId: "Europe/Paris" } })
  })

  it("uses the value the called workflows agree on", () => {
    expect(resolveWorkflowBrowser(source("Root"), [
      source("Login", { locale: "fr-FR", timezoneId: "Europe/Paris" }),
      source("Checkout", { locale: "fr-FR", timezoneId: "Europe/Paris" }),
      source("Plain"),
    ])).toEqual({ kind: "settings", settings: { locale: "fr-FR", timezoneId: "Europe/Paris" } })
  })

  it("refuses a conflict between called workflows when the root sets none", () => {
    expect(resolveWorkflowBrowser(source("Root"), [
      source("A", { locale: "fr-FR" }),
      source("B", { locale: "en-US" }),
    ])).toEqual({
      kind: "refused",
      code: "browser_settings_conflict",
      message: 'the called workflows "A" (fr-FR) and "B" (en-US) need different languages, but a run has one browser. Set the language on "Root".',
    })
  })

  it("refuses a value this machine does not support", () => {
    expect(resolveWorkflowBrowser(source("Root", { locale: "xx-YY" }), [])).toEqual({
      kind: "refused",
      code: "browser_settings_unsupported",
      message: 'the workflow "Root" sets the language "xx-YY", which is not supported on this machine. Change it in Browser for this workflow.',
    })
    expect(resolveWorkflowBrowser(source("Root", { timezoneId: "Mars/Base" }), [])).toEqual({
      kind: "refused",
      code: "browser_settings_unsupported",
      message: 'the workflow "Root" sets the time zone "Mars/Base", which is not supported on this machine. Change it in Browser for this workflow.',
    })
    expect(resolveWorkflowBrowser(source("Root", { locale: "und" }), [])).toEqual({
      kind: "refused",
      code: "browser_settings_unsupported",
      message: 'the workflow "Root" sets the language "und", which is not supported on this machine. Change it in Browser for this workflow.',
    })
  })
})
