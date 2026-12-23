import type { CanvasSettings } from "@shared/types/CanvasSettings"
import { CanvasSettingsSchema } from "@shared/zod-schemas/CanvasSettingsSchema"
import type { AppSettingsRepository } from "../repositories"
import { ValidationError } from "../ipc/errors"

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
    const raw = this.settings.get(SETTINGS_KEY)
    if (raw === undefined) return DEFAULT_CANVAS_SETTINGS
    try {
      const parsed = CanvasSettingsSchema.safeParse(JSON.parse(raw))
      return parsed.success ? parsed.data : DEFAULT_CANVAS_SETTINGS
    } catch {
      return DEFAULT_CANVAS_SETTINGS
    }
  }

  /** Validate, then store. Returns what was stored, so the caller reads one shape. */
  public save(input: unknown): CanvasSettings {
    const parsed = CanvasSettingsSchema.safeParse(input)
    if (!parsed.success) throw new ValidationError("These canvas settings are not valid", parsed.error.issues)
    this.settings.set(SETTINGS_KEY, JSON.stringify(parsed.data))
    return parsed.data
  }
}
