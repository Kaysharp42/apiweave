import { STORAGE_CHANNELS } from "../core/ipc/channels"
import type { StorageService } from "../core/services"
import type { PrivilegedCalls } from "./privileged_calls"

/**
 * Settings > Storage. Off the router like network:*: how long history is kept
 * and purging it are the user's call, never an agent's.
 */
export function registerStorageHandlers(calls: Pick<PrivilegedCalls, "handle">, storage: StorageService): void {
  calls.handle(STORAGE_CHANNELS.getSettings, () => storage.getSettings())
  calls.handle(STORAGE_CHANNELS.saveSettings, (settings: unknown) => storage.saveSettings(settings))
  calls.handle(STORAGE_CHANNELS.usage, () => storage.usage())
  calls.handle(STORAGE_CHANNELS.preview, (settings: unknown) => storage.preview(settings))
  calls.handle(STORAGE_CHANNELS.purge, (kind: unknown) => storage.purge(kind))
  calls.handle(STORAGE_CHANNELS.compact, () => storage.compact())
}
