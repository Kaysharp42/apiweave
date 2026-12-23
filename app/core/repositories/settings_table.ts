import type { KVStore, SqliteRow } from "../db"

// Apart from `helpers.ts`, which imports zod: the database worker reads a setting
// from outside app.asar, where no package but better-sqlite3 can be loaded.

/**
 * The `app_settings` get/set/delete trio. Every consumer that stores a scalar
 * preference per key (`agents.default_agent`, `mcp.enabled`, `updates.policy`)
 * does exactly these three statements.
 */
export function getSetting(store: KVStore, key: string): string | undefined {
  return store.get<{ value: string } & SqliteRow>("SELECT value FROM app_settings WHERE key = ?", [key])?.value
}

export function setSetting(store: KVStore, key: string, value: string): void {
  store.set("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", [key, value])
}

export function deleteSetting(store: KVStore, key: string): boolean {
  return store.delete("DELETE FROM app_settings WHERE key = ?", [key]).changes > 0
}
