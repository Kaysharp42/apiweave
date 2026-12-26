import { STATUS_CODES } from "node:http"
import { assertionFailureMessage } from "@shared/analysis/assertion_failure"
import { browserStepLabel } from "@shared/browser/browser_action_labels"
import { containsCredentialMaterial, isSecretKey } from "@shared/credentials/credentials"
import { isQueryPath, readDotPath, resolveExtractorPath } from "@shared/extractors/extractorPath"
import { shortenText } from "@shared/utils/shortenText"
import type { AssertionEvaluation } from "@shared/types/AssertionEvaluation"
import type { Run } from "@shared/types/Run"
import type { RunFilmCheck } from "@shared/types/RunFilmCheck"
import type { RunFilmStep } from "@shared/types/RunFilmStep"
import type { RunResult } from "@shared/types/RunResult"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import { failureMessage, field, statusCodeOf } from "../runner/reporters"
import { BROWSER_STEP_PREFIX } from "../runner/browser/session"
import { SECRET_PLACEHOLDER } from "./secret_utils"

/**
 * One executed step told in facts: its caption, checks and failure. The text is
 * made of fixed patterns filled from the stored run and the workflow version
 * that ran, so a caption never says anything the run did not record.
 *
 * A film leaves the app, like a report, so bodies, headers and query strings
 * stay out. A checked value is the exception, and only a plain one: never under
 * a secret-looking name, never credential-shaped, never a cookie's.
 */

/** Longest value a check shows. */
const VALUE_MAX = 60
const HIDDEN = "a hidden value"

const TYPE_NAMES: Readonly<Record<string, string>> = {
  assertion: "Check the response",
  delay: "Wait",
  merge: "Join branches",
  workflow: "Call workflow",
  "http-request": "HTTP request",
  grpc: "gRPC call",
  sse: "Event stream",
  websocket: "WebSocket",
}

type StepRequest = NonNullable<RunFilmStep["request"]>
type StoredResults = Pick<Run, "runId" | "results" | "nodeStatuses">

/** A called workflow's steps carry their own run's id, so the same node called twice gives two steps. */
export const filmStepId = (runId: string, nodeId: string): string => `${runId}:${nodeId}`

export function stepName(node: WorkflowNode | undefined, nodeId: string, request: StepRequest | null = null): string {
  const label = node?.label?.trim()
  if (label) return label
  if (node?.type === "browser") return browserStepLabel(node.config)
  if (request !== null) return `${request.method} ${request.path || request.host}`
  return node === undefined ? nodeId : (TYPE_NAMES[node.type] ?? node.type)
}

export function durationText(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

/** Everything a film says about one step that ran. Its id and place are the caller's. */
export function executedStep(
  run: StoredResults,
  result: RunResult,
  node: WorkflowNode | undefined,
): Omit<RunFilmStep, "id" | "part" | "nodeId"> {
  const outcome = result.status === "passed" ? "passed" : "failed"
  const request = requestOf(result)
  const statusCode = statusCodeOf(result) ?? null
  const name = stepName(node, result.nodeId, request)
  const checks = [...expectedStatusCheck(result, statusCode), ...ruleChecks(run, result, node), ...browserChecks(result, name, outcome)]
  return {
    name,
    type: node?.type ?? "node",
    outcome,
    durationMs: result.duration,
    caption: captionOf(name, result, request, statusCode, checks),
    request,
    statusCode,
    statusText: statusCode === null ? null : (STATUS_CODES[statusCode] ?? null),
    attempts: Math.max(1, result.attempts?.length ?? 1),
    page: pageOf(result),
    checks,
    saved: savedNames(result, node),
    note: outcome === "failed" ? failureNote(run, result, statusCode, checks) : null,
    screenshotId: result.browser?.screenshotArtifactId ?? null,
    footageId: result.browser?.footageArtifactId ?? null,
  }
}

function captionOf(name: string, result: RunResult, request: StepRequest | null, statusCode: number | null, checks: readonly RunFilmCheck[]): string {
  const time = durationText(result.duration)
  if (request !== null) {
    const line = `${request.method} ${request.path || request.host}`
    const attempts = (result.attempts?.length ?? 0) > 1 ? ` · ${result.attempts!.length} attempts` : ""
    return [...(name === line ? [] : [name]), line, statusCode === null ? time : `${statusCode} in ${time}`].join(" · ") + attempts
  }
  if (checks.length > 0 && result.browser === undefined) {
    const passed = checks.filter((check) => check.outcome === "passed").length
    return `${name} · ${passed} of ${checks.length} check${checks.length === 1 ? "" : "s"} passed`
  }
  return `${name} · ${time}`
}

/** Method, host and path. The query, fragment and any login in the address are dropped. */
function requestOf(result: RunResult): StepRequest | null {
  const url = field(result.request, "url")
  if (typeof url !== "string" || url === "") return null
  const recorded = field(result.request, "method")
  const method = typeof recorded === "string" ? recorded.toUpperCase() : "GET"
  const parsed = URL.parse(url)
  if (parsed !== null && parsed.host !== "") return { method, host: parsed.host, path: parsed.pathname === "/" ? "" : parsed.pathname }
  return { method, host: url.split(/[?#]/, 1)[0]!.replace(/^[^@/]*@/, ""), path: "" }
}

/** Where a browser step left the page, as a reader of an address bar expects it, without what follows `?` or `#`. */
function pageOf(result: RunResult): string | null {
  const parsed = URL.parse(result.browser?.url ?? "")
  if (parsed === null || parsed.host === "") return null
  return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`
}

function savedNames(result: RunResult, node: WorkflowNode | undefined): string[] {
  const names = (result.extractorOutcomes ?? []).filter((outcome) => outcome.matched).map((outcome) => outcome.variableName)
  const variable = result.browser?.action === "extract" && result.status === "passed" ? field(node?.config, "variable") : undefined
  return typeof variable === "string" && variable !== "" ? [...names, variable] : names
}

function failureNote(run: StoredResults, result: RunResult, statusCode: number | null, checks: readonly RunFilmCheck[]): string {
  if (typeof result.error === "string" && result.error !== "") {
    // A sentence of its own once the prefix is gone.
    const reason = result.error.replace(BROWSER_STEP_PREFIX, "").trim()
    return reason.charAt(0).toUpperCase() + reason.slice(1)
  }
  if (checks.some((check) => check.outcome === "failed")) return failureMessage(result, run.nodeStatuses[result.nodeId])
  return statusCode !== null && statusCode >= 400 ? `The service answered ${statusCode}` : failureMessage(result, run.nodeStatuses[result.nodeId])
}

// -------------------- Checks --------------------

function expectedStatusCheck(result: RunResult, statusCode: number | null): RunFilmCheck[] {
  if (result.expectedStatus === undefined || statusCode === null) return []
  const codes = [result.expectedStatus].flat()
  if (codes.length === 0) return []
  const expected = codes.join(" or ")
  const passed = codes.includes(statusCode)
  return [{ text: `status is ${expected}`, outcome: passed ? "passed" : "failed", ...(passed ? {} : { expected, received: String(statusCode) }) }]
}

function browserChecks(result: RunResult, name: string, outcome: "passed" | "failed"): RunFilmCheck[] {
  const step = result.browser
  if (step === undefined || !step.action.startsWith("expect-")) return []
  if (outcome === "passed") return [{ text: name, outcome }]
  return [{ text: name, outcome, ...compared("expected", valueText(step.expected)), ...compared("received", valueText(step.actual)) }]
}

function ruleChecks(run: StoredResults, result: RunResult, node: WorkflowNode | undefined): RunFilmCheck[] {
  const rules: unknown = field(node?.config, "assertions")
  return (result.assertions ?? []).map((rule) => {
    const written = Array.isArray(rules) ? field(rules[rule.ruleIndex], "expectedValue") : undefined
    const hidden = namesSecret(rule)
    const expected = hidden ? HIDDEN : valueText(written)
    const text = ruleText(rule, expected)
    const read = { ruleIndex: rule.ruleIndex, ...sourceStep(run, rule) }
    if (rule.outcome === "pass") return { text, outcome: "passed", ...read }
    if (rule.outcome === "skipped") return { text, outcome: "skipped", ...read }
    const received = hidden ? undefined : receivedText(run, rule)
    return {
      text,
      outcome: "failed",
      ...read,
      ...compared("expected", expected),
      ...compared("received", received),
      ...(received === undefined ? { reason: assertionFailureMessage(rule) } : {}),
    }
  })
}

/**
 * The step whose response a rule read. The run records no source for a
 * variable, or when several requests lead to the rule, and a source that did
 * not run is no step of the film.
 */
function sourceStep(run: StoredResults, rule: AssertionEvaluation): { sourceStepId?: string } {
  const read = run.results.some((result) => result.nodeId === rule.sourceNodeId && hasRun(result))
  return read ? { sourceStepId: filmStepId(run.runId, rule.sourceNodeId!) } : {}
}

/** Whether a result is a step that ran, not one that was skipped. */
export function hasRun(result: RunResult): boolean {
  return result.status === "passed" || result.status === "failed"
}

function compared<K extends "expected" | "received">(key: K, value: string | undefined): { [P in K]?: string } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: string })
}

/** `total equals 42.00`; without a value to show, only what was compared. */
function ruleText(rule: AssertionEvaluation, expected: string | undefined): string {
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

function ruleSubject(rule: AssertionEvaluation): string {
  if (rule.source === "status") return "status"
  if (rule.source === "headers") return `header ${rule.path}`
  if (rule.source === "cookies") return `cookie ${rule.path}`
  if (rule.source === "variables") return rule.path
  const path = rule.path.replace(/^\$\./, "").replace(/^response\./, "")
  return path === "" || path === "body" ? "response body" : path.replace(/^body\./, "")
}

/** Whether the rule reads something whose name says it holds a secret, or a cookie, which usually is one. */
function namesSecret(rule: AssertionEvaluation): boolean {
  return rule.source === "cookies" || rule.path.split(/[^A-Za-z0-9_-]+/).some((part) => part !== "" && isSecretKey(part))
}

/**
 * The value a failed rule read, from the stored, masked response. Undefined when
 * it cannot be read back: a response stored cut short, or a variable, whose
 * stored value is the run's last and not the one compared.
 */
function receivedText(run: StoredResults, rule: AssertionEvaluation): string | undefined {
  if (rule.actualState === "missing") return "nothing"
  if (rule.actualState !== "present" || rule.source === "variables") return undefined
  const response = run.results.find((result) => result.nodeId === rule.sourceNodeId)?.response
  const value = readRuleValue(rule, response)
  if (rule.operator === "count") return Array.isArray(value) || typeof value === "string" ? String(value.length) : undefined
  return valueText(value)
}

function readRuleValue(rule: AssertionEvaluation, response: unknown): unknown {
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
function valueText(value: unknown): string | undefined {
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
