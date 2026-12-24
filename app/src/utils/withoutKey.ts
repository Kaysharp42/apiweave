/** A record without one of its keys. */
export function withoutKey<T>(
  all: Readonly<Record<string, T>>,
  key: string,
): Readonly<Record<string, T>> {
  const rest = { ...all };
  delete rest[key];
  return rest;
}
