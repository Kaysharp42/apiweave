/**
 * JSON with object keys sorted, so two encodings of the same graph compare
 * equal. A tab's workflow comes from both raw IPC responses (`workflows.get`
 * in the sidebar, a rename's echo) and `WorkflowSchema`-parsed ones (the
 * canvas's own reload), and those order the same keys differently.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) =>
    nested !== null && typeof nested === "object" && !Array.isArray(nested)
      ? Object.fromEntries(
          Object.entries(nested as Record<string, unknown>).sort(
            ([left], [right]) => (left < right ? -1 : left > right ? 1 : 0),
          ),
        )
      : nested,
  );
}
