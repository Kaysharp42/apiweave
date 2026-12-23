import type { ExtractorOutcome } from "../types/ExtractorOutcome"

/** How a step failed by `extractorMiss: "fail"` starts its error. Names and paths only follow, so it is stored as written. */
export const EXTRACTOR_MISS_PREFIX = "Extractor found no value: "

export function extractorMisses(outcomes: readonly ExtractorOutcome[] | undefined): ExtractorOutcome[] {
  return (outcomes ?? []).filter((outcome) => !outcome.matched)
}

/** One line per miss, for a step that passed. Names and paths, never values. */
export function extractorWarnings(outcomes: readonly ExtractorOutcome[] | undefined): string[] {
  return extractorMisses(outcomes).map(({ variableName, path, keptEarlierValue }) => {
    const line = `No value for ${variableName} at ${path}.`
    if (keptEarlierValue === undefined) return line
    return `${line} ${keptEarlierValue ? "The variable keeps its earlier value." : "The variable is not set."}`
  })
}

/** The error of a step that fails on a miss; undefined when every extractor found a value. */
export function extractorMissError(outcomes: readonly ExtractorOutcome[] | undefined): string | undefined {
  const [first, ...rest] = extractorMisses(outcomes)
  if (first === undefined) return undefined
  const more = rest.length > 0 ? ` (+${rest.length} more)` : ""
  return `${EXTRACTOR_MISS_PREFIX}${first.variableName} (${first.path})${more}`
}
