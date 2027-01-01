/**
 * The response time at which Home itself calls a call slower: the later of
 * 1.3× its usual time and 50 ms over it (`computeDurationPace` in
 * `core/services/run_pace.ts`). The suggested assertion limit is that line
 * rounded up to the next 10 ms.
 */
export function suggestedLimitMs(usualMs: number): number {
  const threshold = Math.max(usualMs * 1.3, usualMs + 50);
  return Math.ceil((threshold - Number.EPSILON * threshold) / 10) * 10;
}
