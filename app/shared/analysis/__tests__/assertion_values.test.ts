import { describe, expect, it } from "vitest"
import { failureSentence, comparedValues } from "../assertion_values"
import type { AssertionEvaluation } from "../../types/AssertionEvaluation"
import type { Run } from "../../types/Run"

type StoredResults = Pick<Run, "runId" | "results" | "nodeStatuses">

function rule(overrides: Partial<AssertionEvaluation> = {}): AssertionEvaluation {
  return {
    ruleIndex: 0,
    source: "prev",
    path: "response.body.name",
    operator: "equals",
    sourceNodeId: "http-1",
    expectedState: "literal",
    expectedType: "string",
    actualState: "present",
    actualType: "string",
    outcome: "fail",
    reasonCode: "comparison-failed",
    ...overrides,
  }
}

function config(expectedValue: unknown) {
  return { assertions: [{ source: "prev", path: "response.body.name", operator: "equals", expectedValue }] }
}

function results(responseBody: unknown = { name: "Ivy" }, headers: Record<string, string> = {}): StoredResults {
  return {
    runId: "run-1",
    nodeStatuses: {},
    results: [
      {
        nodeId: "http-1",
        status: "passed",
        duration: 1,
        response: { statusCode: 200, headers, body: responseBody },
      },
    ],
  } as unknown as StoredResults
}

describe("failureSentence", () => {
  it("says expected and received for equals", () => {
    expect(failureSentence(rule(), config("Rose"), results())).toBe(
      "body.name: expected Rose, received Ivy",
    )
  })

  it("uses the film's words for another operator, then received", () => {
    const r = rule({ path: "response.body.id", operator: "gt", expectedType: "number", actualType: "number" })
    expect(failureSentence(r, config("500"), results({ id: 512 }))).toBe(
      "id is above 500, received 512",
    )
  })

  it("says received nothing when the value is missing", () => {
    const r = rule({ actualState: "missing", actualType: null })
    expect(failureSentence(r, config("Rose"), results())).toBe(
      "body.name: expected Rose, received nothing",
    )
  })

  it.each([
    ["exists", "response.body.id", "missing", {}, "body.id: expected a value, received nothing"],
    ["exists", "response.body.accessToken", "missing", {}, "body.accessToken: expected a value, received nothing"],
    ["notExists", "response.body.name", "present", { name: "Ivy" }, "body.name: expected nothing, received Ivy"],
    ["notExists", "response.body.password", "present", { password: "hunter2" }, "body.password: expected nothing, received a hidden value"],
    ["notExists", "response.body.list", "present", { list: [1] }, "body.list: expected nothing, received a value"],
  ] as const)("of %s on %s (%s) says what was there", (operator, path, actualState, body, said) => {
    const r = rule({ operator, path, actualState, expectedState: "not-required", expectedType: null })
    expect(failureSentence(r, config(""), results(body))).toBe(said)
  })

  it("hides secret names, cookie values and credential-shaped values", () => {
    const secretName = rule({ path: "response.body.password" })
    expect(failureSentence(secretName, config("Rose"), results({ password: "hunter2" }))).toBe(
      "body.password: the values differ. They are hidden because they can be secret.",
    )
    const cookie = rule({ source: "cookies", path: "session" })
    expect(failureSentence(cookie, config("abc"), results({}, {}))).toBe(
      "cookie session: the values differ. They are hidden because they can be secret.",
    )
    const token = failureSentence(rule({ path: "response.body.note" }), config("Rose"), results({ note: "Bearer abc123" }))
    expect(token).toBe(
      "body.note: the values differ. They are hidden because they can be secret.",
    )
    expect(token).not.toContain("Bearer")
  })

  it("says a missing secret has nothing, not a hidden received value", () => {
    const secretName = rule({
      path: "response.body.password",
      actualState: "missing",
      actualType: null,
    })
    expect(failureSentence(secretName, config("Rose"), results())).toBe(
      "body.password: expected a hidden value, received nothing",
    )
  })

  it("says a hidden failed operator check failed", () => {
    const contains = rule({
      path: "response.body.password",
      operator: "contains",
    })
    expect(failureSentence(contains, config("Rose"), results({ password: "hunter2" }))).toBe(
      "body.password: the check failed. The values are hidden because they can be secret.",
    )
  })

  it("keeps a header secret in other letters hidden", () => {
    const header = rule({ source: "headers", path: "X-API-KEY" })
    const sentence = failureSentence(header, config("secret-key"), results({}, { "x-api-key": "abc123" }))
    expect(sentence).toBe(
      "header X-API-KEY: the values differ. They are hidden because they can be secret.",
    )
    expect(sentence).not.toContain("abc123")
  })

  it("points at the answer for an object, a list or a stored response cut short", () => {
    expect(failureSentence(rule({ path: "response.body.items" }), config("Rose"), results({ items: [1, 2] }))).toBe(
      "body.items: does not match. Open the answer to compare",
    )
    expect(failureSentence(rule({ path: "response.body.name" }), config("Rose"), { runId: "r", nodeStatuses: {}, results: [] } as unknown as StoredResults)).toBe(
      "body.name: does not match. Open the answer to compare",
    )
  })

  it("says today's sentence for a variable", () => {
    const variable = rule({ source: "variables", path: "token" })
    expect(failureSentence(variable, config("Rose"), results())).toBe("Value does not match")
  })

  it("says the runner's detail when it has one", () => {
    expect(failureSentence(rule({ detail: "Response schema changed" }), config("Rose"), results())).toBe(
      "Response schema changed",
    )
  })

  it("adds today's type sentence after the comparison", () => {
    const typed = rule({ expectedType: "integer", actualType: "string" })
    expect(failureSentence(typed, config(7), results({ name: "seven" }))).toBe(
      "body.name: expected 7, received seven (expected integer, found string)",
    )
  })

  it("leaves expected out when the compared config is not known", () => {
    expect(failureSentence(rule(), undefined, results())).toBe(
      "body.name: does not match, received Ivy",
    )
    const total = rule({ path: "response.body.total", operator: "gt", expectedType: "number", actualType: "number" })
    expect(failureSentence(total, undefined, results({ total: 512 }))).toBe(
      "body.total: does not match, received 512",
    )
  })

  it("cuts a long value as the film does", () => {
    const long = "a".repeat(80)
    const sentence = failureSentence(rule(), config("Rose"), results({ name: long }))
    expect(sentence).toContain("…")
    expect(sentence).not.toContain(long)
  })
})

describe("comparedValues", () => {
  it("reads the subject, expected and received as the film does", () => {
    expect(comparedValues(rule(), config("Rose"), results())).toEqual({
      subject: "body.name",
      expected: "Rose",
      received: "Ivy",
    })
  })
})
