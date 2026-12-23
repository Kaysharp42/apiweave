import type { StorageDataKind } from "./StorageDataKind"
import type { StorageSettings } from "./StorageSettings"
import type { StorageUsage } from "./StorageUsage"

/**
 * Settings › Storage, exposed by preload as `__APIWEAVE_STORAGE__`. Off the
 * router: a local agent must not purge history or shorten how long it is kept.
 */
export type StorageBridge = {
  readonly getSettings: () => Promise<StorageSettings>
  /** Saves the limits and applies them now, deleting what falls outside them. */
  readonly saveSettings: (settings: StorageSettings) => Promise<StorageSettings>
  readonly usage: () => Promise<StorageUsage>
  /** How many items of each kind saving `settings` would delete now. */
  readonly preview: (settings: StorageSettings) => Promise<Readonly<Record<StorageDataKind, number>>>
  /** Deletes everything of one kind (never a live run or today's log), then returns the space to the disk. */
  readonly purge: (kind: StorageDataKind) => Promise<{ readonly deleted: number }>
  /** Returns unused space inside the database file to the disk. */
  readonly compact: () => Promise<{ readonly freedBytes: number }>
}
