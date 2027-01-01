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

type StoredResults = Pick<Run, "runId" | "results" | "nodeStatuses">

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
