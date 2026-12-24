import type { BrowserSettings } from "@shared/types/BrowserSettings"
import { BrowserSettingsSchema } from "@shared/zod-schemas/BrowserSettingsSchema"
import type { AppSettingsRepository } from "../repositories"
import { readStoredSetting, saveStoredSetting } from "./stored_settings"

const SETTINGS_KEY = "browser.settings"

/** An auto-chosen browser and a headless run: nothing to explain, nothing on screen. */
export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = { showBrowser: false }

/**
 * Settings > Browser: which installed browser a run drives and whether it is
 * visible. Machine-wide, like the network settings, so it lives in
 * `app_settings` and is never part of a workflow or an export.
 *
 * Nothing here opens a browser: the stored settings are read on every launch
 * decision, and `core/runner/browser/detect.ts` is what probes the machine.
 */
export class BrowserSettingsService {
  public constructor(private readonly settings: AppSettingsRepository) {}

  /** The stored settings; unreadable or stale data falls back to the default. */
  public get(): BrowserSettings {
    return readStoredSetting(this.settings, SETTINGS_KEY, BrowserSettingsSchema, DEFAULT_BROWSER_SETTINGS)
  }

  /** Validate, then store. Returns what was stored, so the caller reads one shape. */
  public save(input: unknown): BrowserSettings {
    return saveStoredSetting(this.settings, SETTINGS_KEY, BrowserSettingsSchema, input, "These browser settings are not valid")
  }
}
