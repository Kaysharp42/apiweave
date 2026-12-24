import type { StorageSettings } from "@shared/types/StorageSettings"
import { DEFAULT_STORAGE_SETTINGS, STORAGE_LIMIT_CHOICES } from "@shared/constants/storageLimits"
import type { KVStore } from "../db"
import { getSetting, setSetting } from "./settings_table"

const KEYS = Object.keys(DEFAULT_STORAGE_SETTINGS) as (keyof StorageSettings)[]

/** Settings › Storage in `app_settings`: one JSON value under `storage.<name>` per limit. */
export class StorageSettingsRepository {
  public constructor(private readonly store: KVStore) {}

  /** A stored value the page does not offer reads as the default. */
  public read(): StorageSettings {
    return Object.fromEntries(
      KEYS.map((key) => {
        const stored = getSetting(this.store, `storage.${key}`)
        const choices: readonly (number | boolean | null)[] = STORAGE_LIMIT_CHOICES[key]
        const value = choices.find((choice) => JSON.stringify(choice) === stored)
        return [key, value === undefined ? DEFAULT_STORAGE_SETTINGS[key] : value]
      }),
    ) as StorageSettings
  }

  public write(settings: StorageSettings): void {
    this.store.transaction((tx) => {
      for (const key of KEYS) setSetting(tx, `storage.${key}`, JSON.stringify(settings[key]))
    })
  }
}
