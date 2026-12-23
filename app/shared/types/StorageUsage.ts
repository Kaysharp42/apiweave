import type { StorageDataKind } from "./StorageDataKind"

/**
 * What takes up space, per kind. `runs` leaves screenshots out, and counts only
 * what a purge would delete: live runs and today's log are not in it.
 */
export type StorageUsage = Readonly<Record<StorageDataKind, { readonly count: number; readonly bytes: number }>> & {
  /** Unused space inside the database file, which compacting returns to the disk. */
  readonly freeBytes: number
}
