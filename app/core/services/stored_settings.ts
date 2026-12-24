import type { z } from "zod"
import type { AppSettingsRepository } from "../repositories"
import { ValidationError } from "../ipc/errors"

/** A JSON setting in `app_settings`; unreadable or stale data falls back to the default. */
export function readStoredSetting<T>(settings: AppSettingsRepository, key: string, schema: z.ZodType<T>, fallback: T): T {
  const raw = settings.get(key)
  if (raw === undefined) return fallback
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : fallback
  } catch {
    // A row that is not JSON at all is as unusable as one that is the wrong shape.
    return fallback
  }
}

/** Validate, then store. Returns what was stored, so the caller reads one shape. */
export function saveStoredSetting<T>(
  settings: AppSettingsRepository,
  key: string,
  schema: z.ZodType<T>,
  input: unknown,
  invalidMessage: string,
): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new ValidationError(invalidMessage, parsed.error.issues)
  settings.set(key, JSON.stringify(parsed.data))
  return parsed.data
}
