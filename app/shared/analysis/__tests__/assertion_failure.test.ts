import { describe, expect, it } from "vitest"
import type { AssertionEvaluation } from "../../types/AssertionEvaluation"
import {
  assertionFailureMessage,
  assertionTypeMismatch,
} from "../assertion_failure"

/** One failed rule as the runner records it: types, never the compared values. */
function failed(
  overrides: Partial<AssertionEvaluation> = {},
): AssertionEvaluation {
  return {
    ruleIndex: 0,
    source: "prev",
    path: "response.body.price",
    operator: "equals",
    sourceNodeId: "http_1",
    expectedState: "literal",
    expectedType: "number",
    actualState: "present",
    actualType: "string",
    outcome: "fail",
    reasonCode: "comparison-failed",
    ...overrides,
  }
}

describe("assertionFailureMessage", () => {
  it("names the type a failed rule wanted and the type it found", () => {
    // `price type integer` against "89.00": the asserted type is recorded as
    // the expected type, so the message can say why the rule did not pass.
    expect(
      assertionFailureMessage(
        failed({ operator: "type", expectedType: "integer" }),
      ),
    ).toBe("Expected integer, found string")
    expect(
      assertionFailureMessage(
        failed({ expectedType: "number", actualType: "string" }),
      ),
    ).toBe("Expected number, found string")
  })

  it("keeps the generic sentence when the compared types agree", () => {
    expect(
      assertionFailureMessage(failed({ expectedType: "string", actualType: "string" })),
    ).toBe("Value does not match")
  })

  it("says a missing value is missing, whatever type the rule wanted", () => {
    expect(
      assertionFailureMessage(
        failed({
          operator: "type",
          expectedType: "integer",
          actualState: "missing",
          actualType: null,
        }),
      ),
    ).toBe("Value is missing")
  })

  it("prefers the runner's own detail, and its reason code's words otherwise", () => {
    expect(
      assertionFailureMessage(
        failed({ detail: "2 schema violations", expectedType: "object", actualType: "string" }),
      ),
    ).toBe("2 schema violations")
    expect(
      assertionFailureMessage(failed({ reasonCode: "source-unavailable", actualType: null })),
    ).toBe("No upstream response to check")
    expect(
      assertionFailureMessage(failed({ reasonCode: "ambiguous-source", actualType: null })),
    ).toBe("More than one upstream response to check")
    expect(
      assertionFailureMessage(failed({ reasonCode: "template-unresolved", actualType: null })),
    ).toBe("Expected value still contains a template")
    expect(assertionFailureMessage(failed({ reasonCode: "comparison-error" }))).toBe(
      "The comparison could not run",
    )
    expect(
      assertionFailureMessage(failed({ reasonCode: "legacy-result", actualType: null })),
    ).toBe("Recorded by an older run")
  })

  it("does not call a type difference the reason when the operator compares a length or a pattern", () => {
    // A count rule compares the array's length with a count: "Expected string,
    // found array" would be a false diagnosis, not an explanation.
    expect(
      assertionFailureMessage(
        failed({ operator: "count", expectedType: "string", actualType: "array" }),
      ),
    ).toBe("Value does not match")
    // gt/lt coerce both sides to numbers; the recorded types say nothing.
    expect(
      assertionFailureMessage(
        failed({ operator: "gt", expectedType: "string", actualType: "number" }),
      ),
    ).toBe("Value does not match")
    // notEquals fails because the values *did* match; the types are not why.
    expect(
      assertionFailureMessage(
        failed({ operator: "notEquals", expectedType: "number", actualType: "string" }),
      ),
    ).toBe("Value does not match")
  })

  it("has nothing to compare when the rule names no expected type", () => {
    expect(
      assertionFailureMessage(failed({ operator: "notExists", expectedType: null })),
    ).toBe("Value does not match")
  })
})

describe("assertionTypeMismatch", () => {
  it("returns the sentence only for a failed rule whose recorded types explain it", () => {
    expect(
      assertionTypeMismatch(failed({ operator: "type", expectedType: "integer" })),
    ).toBe("Expected integer, found string")
    // A pass has no failure to explain, even when its types differ (a numeric
    // string equals the number it reads as).
    expect(
      assertionTypeMismatch(failed({ outcome: "pass", reasonCode: "passed" })),
    ).toBeNull()
    expect(assertionTypeMismatch(failed({ actualType: "number" }))).toBeNull()
    expect(
      assertionTypeMismatch(failed({ expectedType: null, actualType: "string" })),
    ).toBeNull()
  })
})
