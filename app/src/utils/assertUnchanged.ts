/** Keys in order, so that the same record reads the same however it was stored. */
export function sameValue(a: unknown, b: unknown): boolean {
  const read = (value: unknown): string | undefined =>
    JSON.stringify(value, (_key, entry: unknown) =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry)
        ? Object.fromEntries(Object.entries(entry).sort())
        : entry,
    );
  return read(a) === read(b);
}

/**
 * Refuses a save over a record that is no longer the one its form was opened
 * on, as after a branch switch or a sync. `current` is undefined once it is gone.
 */
export function assertUnchanged<T>(
  noun: string,
  opened: T,
  current: T | undefined,
): void {
  if (sameValue(opened, current)) return;
  throw new Error(
    `This ${noun} changed since you opened it, so nothing was saved. Copy what you need, then reopen it.`,
  );
}
