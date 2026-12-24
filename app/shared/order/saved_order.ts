/** `items` in a saved order of their ids. Those it does not name come first, as they were. */
export function inSavedOrder<T>(items: readonly T[], order: readonly string[], idOf: (item: T) => string): T[] {
  const rank = new Map(order.map((id, index) => [id, index]))
  return [...items].sort((left, right) => (rank.get(idOf(left)) ?? -1) - (rank.get(idOf(right)) ?? -1))
}
