import { pageStorage } from "./pageStorage";

const STORAGE_PREFIX = "apiweave:v1:";

/**
 * Preferences are written to both the versioned key and the bare one: the
 * versioned key is the contract, and the bare key is what an older build (and
 * therefore a downgrade) reads.
 */
/** A preference kept under both its names. */
type StoredName = "autoSaveEnabled" | "themePreference";

export function getStoredValue(key: StoredName): string | null {
  const versionedKey = `${STORAGE_PREFIX}${key}` as const;
  return pageStorage.getItem(versionedKey) ?? pageStorage.getItem(key);
}

export function setStoredValue(key: StoredName, value: string): void {
  pageStorage.setItem(`${STORAGE_PREFIX}${key}`, value);
  pageStorage.setItem(key, value);
}
