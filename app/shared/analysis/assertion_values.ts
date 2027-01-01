import { assertionFailureMessage, assertionTypeMismatch } from "./assertion_failure"
import { containsCredentialMaterial, isSecretKey } from "../credentials/credentials"
import { isQueryPath, readDotPath, resolveExtractorPath } from "../extractors/extractorPath"
import { shortenText } from "../utils/shortenText"
import { field } from "../utils/field"
import { SECRET_PLACEHOLDER } from "../constants/secretPlaceholder"
import type { AssertionEvaluation } from "../types/AssertionEvaluation"
import type { Run } from "../types/Run"

/** Longest value a check shows. */
export const VALUE_MAX = 60
export const HIDDEN = "a hidden value"

export type StoredResults = Pick<Run, "runId" | "results" | "nodeStatuses">

export function ruleSubject(rule: AssertionEvaluation): string {
  if (rule.source === "status") return "status"
  if (rule.source === "headers") return `header ${rule.path}`
  if (rule.source === "cookies") return `cookie ${rule.path}`
  if (rule.source === "variables") return rule.path
  const path = rule.path.replace(/^\$\./, "").replace(/^response\./, "")
  return path === "" || path === "body" ? "response body" : path.replace(/^body\./, "")
}

/** Whether the rule reads something whose name says it holds a secret, or a cookie, which usually is one. */
export function namesSecret(rule: AssertionEvaluation): boolean {
  return rule.source === "cookies" || rule.path.split(/[^A-Za-z0-9_-]+/).some((part) => part !== "" && isSecretKey(part))
}

/**
 * The value a failed rule read, from the stored, masked response. Undefined when
 * it cannot be read back: a response stored cut short, or a variable, whose
 * stored value is the run's last and not the one compared.
 */
export function receivedText(run: StoredResults, rule: AssertionEvaluation): string | undefined {
  if (rule.actualState === "missing") return "nothing"
  if (rule.actualState !== "present" || rule.source === "variables") return undefined
  const response = run.results.find((result) => result.nodeId === rule.sourceNodeId)?.response
  const value = readRuleValue(rule, response)
  if (rule.operator === "count") return Array.isArray(value) || typeof value === "string" ? String(value.length) : undefined
  return valueText(value)
}

export function readRuleValue(rule: AssertionEvaluation, response: unknown): unknown {
  if (rule.source === "status") return field(response, "statusCode")
  if (rule.source === "headers") {
    const headers = field(response, "headers")
    if (typeof headers !== "object" || headers === null) return undefined
    return Object.entries(headers).find(([name]) => name.toLowerCase() === rule.path.toLowerCase())?.[1]
  }
  if (isQueryPath(rule.path)) return resolveExtractorPath({ response, body: field(response, "body") }, rule.path).value
  return readDotPath(response, rule.path.replace(/^response\./, ""))
}

/** A plain value as text: placeholders by name, credentials hidden, long text cut. Undefined for an object or a list. */
export function valueText(value: unknown): string | undefined {
  if (value === null || typeof value === "number" || typeof value === "boolean") return String(value)
  if (typeof value !== "string") return undefined
  if (value.includes(SECRET_PLACEHOLDER) || /\{\{\s*secrets\./.test(value) || containsCredentialMaterial(value)) return HIDDEN
  const flat = value
    .replace(/\{\{\s*(?:(?:variables|env|data)\.)?([^{}]+?)\s*\}\}/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
  if (flat === "") return "an empty text"
  return shortenText(flat, VALUE_MAX)
}

/** `total equals 42.00`; without a value to show, only what was compared. */
export function ruleText(rule: AssertionEvaluation, expected: string | undefined): string {
  const subject = ruleSubject(rule)
  const against = (words: string): string => (expected === undefined ? `${subject} ${words} the expected value` : `${subject} ${words} ${expected}`)
  switch (rule.operator) {
    case "equals":
      return against("equals")
    case "notEquals":
      return against("does not equal")
    case "contains":
      return against("contains")
    case "notContains":
      return against("does not contain")
    case "gt":
      return against("is above")
    case "gte":
      return against("is at least")
    case "lt":
      return against("is below")
    case "lte":
      return against("is at most")
    case "matches":
      return against("matches")
    case "notMatches":
      return against("does not match")
    case "count":
      return expected === undefined ? `${subject} has the expected length` : `${subject} has length ${expected}`
    case "type":
      return expected === undefined ? `${subject} has the expected type` : `${subject} is of type ${expected}`
    case "exists":
      return `${subject} is present`
    case "notExists":
      return `${subject} is absent`
    case "matchesSchema":
      return `${subject} matches its schema`
    case "matchesSnapshot":
      return `${subject} matches its snapshot`
  }
}

/** The compared values the film records for one rule, read from the same stored run and workflow config. */
export function comparedValues(
  rule: AssertionEvaluation,
  config: unknown,
  results: StoredResults,
): { readonly subject: string; readonly expected?: string; readonly received?: string } {
  const rules: unknown = field(config, "assertions")
  const written = Array.isArray(rules) ? field(rules[rule.ruleIndex], "expectedValue") : undefined
  const hidden = namesSecret(rule)
  const expected = hidden ? HIDDEN : valueText(written)
  const received = hidden ? undefined : receivedText(results, rule)
  return {
    subject: displaySubject(rule),
    ...(expected === undefined ? {} : { expected }),
    ...(received === undefined ? {} : { received }),
  }
}

/** The path the user wrote, without the `response.` prefix, for a sentence's subject. */
function displaySubject(rule: AssertionEvaluation): string {
  if (rule.source !== "prev") return ruleSubject(rule)
  const path = rule.path.replace(/^\$\./, "").replace(/^response\./, "")
  return path === "" || path === "body" ? "response body" : path
}

function withTypeSuffix(rule: AssertionEvaluation, sentence: string): string {
  const mismatch = assertionTypeMismatch(rule)
  if (mismatch === null) return sentence
  const note = `(${mismatch.charAt(0).toLowerCase()}${mismatch.slice(1)})`
  return sentence.endsWith(".") ? `${sentence.slice(0, -1)} ${note}.` : `${sentence} ${note}`
}

function missingFailure(rule: AssertionEvaluation, subject: string, expected: string | undefined): string {
  const missingExpected = namesSecret(rule) ? HIDDEN : expected
  if (rule.operator === "equals") {
    return missingExpected === undefined
      ? `${subject}: does not match, received nothing`
      : `${subject}: expected ${missingExpected}, received nothing`
  }
  if (missingExpected === undefined || missingExpected === HIDDEN) {
    return `${subject}: does not match, received nothing`
  }
  return `${ruleText(rule, missingExpected)}, received nothing`
}

/** A rule about being there compares no value, so its sentence names none as expected. */
function presenceFailure(rule: AssertionEvaluation, subject: string, received: string | undefined): string | undefined {
  if (rule.operator === "exists" && rule.actualState === "missing") {
    return `${subject}: expected a value, received nothing`
  }
  if (rule.operator !== "notExists") return undefined
  const hidden = namesSecret(rule) || received === HIDDEN
  return `${subject}: expected nothing, received ${hidden ? "a hidden value" : (received ?? "a value")}`
}

function hiddenFailure(rule: AssertionEvaluation, subject: string): string {
  return rule.operator === "equals"
    ? `${subject}: the values differ. They are hidden because they can be secret.`
    : `${subject}: the check failed. The values are hidden because they can be secret.`
}

/**
 * What a failed check compared, in words for the window. Reads no value the
 * runner did not already record masked; an answer or token it cannot show as
 * text is hidden.
 */
export function failureSentence(
  rule: AssertionEvaluation,
  config: unknown,
  results: StoredResults,
): string {
  if (rule.detail !== undefined || rule.source === "variables") {
    return assertionFailureMessage(rule)
  }
  if (rule.reasonCode !== "comparison-failed") {
    return assertionFailureMessage(rule)
  }
  const subject = displaySubject(rule)
  const values = comparedValues(rule, config, results)
  const expected = values.expected
  const received = values.received
  const presence = presenceFailure(rule, subject, received)
  if (presence !== undefined) return presence
  if (rule.actualState === "missing") {
    return withTypeSuffix(rule, missingFailure(rule, subject, expected))
  }
  if (namesSecret(rule) || expected === HIDDEN || received === HIDDEN) {
    return hiddenFailure(rule, subject)
  }
  if (received === undefined) {
    return withTypeSuffix(rule, `${subject}: does not match. Open the answer to compare`)
  }
  if (expected === undefined) {
    return withTypeSuffix(rule, `${subject}: does not match, received ${received}`)
  }
  if (rule.operator === "equals") {
    return withTypeSuffix(rule, `${subject}: expected ${expected}, received ${received}`)
  }
  return withTypeSuffix(rule, `${ruleText(rule, expected)}, received ${received}`)
}
