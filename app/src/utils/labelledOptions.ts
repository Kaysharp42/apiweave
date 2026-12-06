/** A table of labels keyed by option value, as the `{ value, label }` list a select takes. */
export function labelledOptions<T extends string>(
  labels: Record<T, string>,
): { value: T; label: string }[] {
  return (Object.entries(labels) as [T, string][]).map(([value, label]) => ({
    value,
    label,
  }));
}
