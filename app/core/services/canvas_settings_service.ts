import type { CanvasSettings } from "@shared/types/CanvasSettings"
import { CanvasSettingsSchema } from "@shared/zod-schemas/CanvasSettingsSchema"
import type { AppSettingsRepository } from "../repositories"
import { readStoredSetting, saveStoredSetting } from "./stored_settings"

const SETTINGS_KEY = "canvas.settings"

export const DEFAULT_CANVAS_SETTINGS: CanvasSettings = { defaultLayout: "rows" }

/**
 * Settings > Canvas > Default layout. Kept in `app_settings` rather than the
 * renderer's localStorage so the main process, and so imports and agents, read
 * the same value as the canvas.
 */
export class CanvasSettingsService {
  public constructor(private readonly settings: AppSettingsRepository) {}

  /** The stored settings; unreadable or stale data falls back to the default. */
  public get(): CanvasSettings {
    return readStoredSetting(this.settings, SETTINGS_KEY, CanvasSettingsSchema, DEFAULT_CANVAS_SETTINGS)
  }

  /** Validate, then store. Returns what was stored, so the caller reads one shape. */
  public save(input: unknown): CanvasSettings {
    return saveStoredSetting(this.settings, SETTINGS_KEY, CanvasSettingsSchema, input, "These canvas settings are not valid")
  }
}
