import type { KeyValuePair } from "@shared/types/KeyValuePair";

/** A record as editable rows, in the record's own order. */
export function recordToPairs(record: Record<string, string>): KeyValuePair[] {
  return Object.entries(record).map(([key, value]) => ({ key, value }));
}

/** Rows as a record: a row that is switched off or has a blank key is dropped, and keys are trimmed. */
export function pairsToRecord(pairs: KeyValuePair[]): Record<string, string> {
  return Object.fromEntries(
    pairs
      .filter((pair) => pair.active !== false && pair.key.trim() !== "")
      .map((pair) => [pair.key.trim(), pair.value]),
  );
}
