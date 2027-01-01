const comparedConfigs = new WeakMap<object, unknown>();

/** Remember the step config a result was compared against, keyed by the result object. */
export function rememberCompared(result: unknown, config: unknown): void {
  if (typeof result !== "object" || result === null) return;
  comparedConfigs.set(result, config);
}

/** The config a run compared for this result, or undefined when it is not known. */
export function comparedConfigOf(result: unknown): unknown {
  if (typeof result !== "object" || result === null) return undefined;
  return comparedConfigs.get(result);
}
