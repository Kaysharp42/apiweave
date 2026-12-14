import type { AssertionEvaluation } from "../types/AssertionEvaluation"

/**
 * Operators whose recorded expected/actual types explain a failed comparison.
 *
 * `equals` compares the value that was read, and `type` names the type it
 * requires (the runner records that name as `expectedType`, including
 * "integer"). No other operator qualifies: `count` compares a length,
 * `gt`/`gte`/`lt`/`lte` coerce both sides to numbers, `contains` tests the
 * stringified value, and a `matches` rule compares a pattern — there the two
 * types say nothing about why the rule failed and would read as a false
 * diagnosis. `schema`/`snapshot` failures always carry a `detail` instead.
 */
const TYPE_EXPLAINS_FAILURE: ReadonlySet<AssertionEvaluation["operator"]> =
  new Set(["equals", "type"])

/**
 * "Expected integer, found string" when a failed rule's recorded types differ,
 * or null when they agree or cannot explain the failure.
 *
 * Only the type names are read, never the compared values, so this is safe to
 * show anywhere a run is read — the canvas and a report a CI machine keeps.
 */
export function assertionTypeMismatch(
  rule: AssertionEvaluation,
): string | null {
  if (rule.outcome !== "fail") return null
  if (!TYPE_EXPLAINS_FAILURE.has(rule.operator)) return null
  if (rule.expectedType === null || rule.actualType === null) return null
  if (rule.expectedType === rule.actualType) return null
  return `Expected ${rule.expectedType}, found ${rule.actualType}`
}

/**
 * Why one failed rule did not pass, in the runner's own words where it has
 * them: its `detail`, else what its reason code means, else a missing value or
 * the compared types. Only type names are read, never a response body or a
 * token, so the sentence can never echo a value onto the canvas or into a
 * report.
 */
export function assertionFailureMessage(rule: AssertionEvaluation): string {
  if (rule.detail) return rule.detail

  switch (rule.reasonCode) {
    case "source-unavailable":
      return "No upstream response to check"
    case "ambiguous-source":
      return "More than one upstream response to check"
    case "template-unresolved":
      return "Expected value still contains a template"
    case "comparison-error":
      return "The comparison could not run"
    case "skipped-after-failure":
      return "Not checked: an earlier rule failed"
    case "legacy-result":
      return "Recorded by an older run"
    default:
      return rule.actualState === "missing"
        ? "Value is missing"
        : (assertionTypeMismatch(rule) ?? "Value does not match")
  }
}
