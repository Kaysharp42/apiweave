import { EXTRACTOR_MISS_PREFIX } from "@shared/extractors/extractorWarnings"
import type { FailureKind } from "@shared/types/FailureKind"
import { BROWSER_STEP_PREFIX } from "./browser/session"
import { RERUN_REFUSED } from "./executor"
import { HTTPS_DOWNGRADE_MESSAGE, NETWORK_ERROR_PREFIX } from "./safe_http"

/** An error as run history may keep it, and what kind of failure it is. */
interface StoredError {
  readonly text: string
  readonly kind: FailureKind
}

/** A string is a prefix. */
type Matcher = string | RegExp
type Rule = readonly [Matcher, FailureKind]

const matches = (matcher: Matcher, text: string): boolean => (typeof matcher === "string" ? text.startsWith(matcher) : matcher.test(text))

const kindBy = (rules: readonly Rule[], fallback: FailureKind) => (text: string): FailureKind =>
  rules.find(([matcher]) => matches(matcher, text))?.[1] ?? fallback

/** A browser step's diagnosis, without its prefix. The first rule that matches decides. */
const browserKind = kindBy([
  // Refused before the page was touched: a value or a browser that is not there, or a step that cannot run as written.
  [/^(?:\{\{.+\}\} is not set|a placeholder could not be resolved)$/, "could_not_start"],
  [RERUN_REFUSED, "could_not_start"],
  [/^(?:Google Chrome|Microsoft Edge|Playwright (?:Chromium|Firefox)) (?:could not be started:|was not found on this machine\.)/, "could_not_start"],
  ["no supported browser was found on this machine", "could_not_start"],
  [/^the language ".*" is not supported by this browser\./, "could_not_start"],
  [/^the workflow ".*" sets the (?:language|time zone) /, "could_not_start"],
  [/^the called workflows .* need different (?:languages|time zones), /, "could_not_start"],
  ["the step's configuration is invalid", "could_not_start"],
  ["needs review: ", "could_not_start"],
  ["these nodes drive the run's page but are on parallel branches", "could_not_start"],
  ["a for-each with concurrency above 1 cannot call a workflow with browser steps", "could_not_start"],
  [/^the page could not be loaded: (?:it did not finish loading within |\S*(?:TIMED_OUT|TIMEOUT)$)/, "timeout"],
  ["the page could not be loaded: ", "page"],
  [/^the proxy (?:refused its login|could not be reached)\./, "page"],
  ["the browser could not open the page", "page"],
  [/ could not be checked within [\d.]+s: the browser could not open the page or frame it belongs to$/, "page"],
  [/^the page title could not be read within /, "page"],
  [/ (?:was not (?:visible|hidden|found)|did not (?:equal|contain|match) the expected (?:text|value|URL)) within [\d.]+s$/, "check"],
  // `timeoutReason` in browser/step.ts says why an action timed out.
  [/ timed out after [\d.]+s: it was not found\b/, "element_not_found"],
  [/ timed out after [\d.]+s: /, "element_not_ready"],
], "other")

/** The runner's own messages that carry no input values, stored as they are. */
const DIAGNOSES: readonly (readonly [Matcher, FailureKind | ((error: string) => FailureKind)])[] = [
  // The status a retry gave up on.
  [/^HTTP \d{3}$/, "status"],
  // The runner's own network diagnosis names only the host, the system error
  // and its code; resolved secret values are masked before this point.
  [NETWORK_ERROR_PREFIX, kindBy([[/\((?:ETIMEDOUT|UND_ERR_\w*TIMEOUT)\)$/, "timeout"]], "no_answer")],
  // The executor's own Call Workflow diagnoses carry at most the target's name.
  [/^Called workflow(?: '.+')? not found$/, "could_not_start"],
  [/^Call workflow node has no target workflow configured$/, "could_not_start"],
  [/^Call workflow recursion depth exceeded$/, "could_not_start"],
  // A failure verdict with no cause names only the target workflow.
  [/^Sub-workflow .+ failed$/, "called_workflow"],
  [/^Sub-workflow .+ failed in iteration \d+$/, "called_workflow"],
  [/^Sub-workflow .+: \d+ of \d+ iteration\(s\) failed$/, "called_workflow"],
  // The causes a Call Workflow verdict gives for a child step that recorded no
  // error of its own: its failed-rule count, or its status code.
  [/^\d+ assertions? failed$/, "check"],
  [/^Status \d{3}$/, "status"],
  [/^no error reported$/, "other"],
  // Auth diagnoses name secrets, hosts, statuses and OAuth error codes, never values (see core/runner/auth_error.ts).
  [/^(OAuth 2\.0|AWS Signature V4|Digest auth|JWT)\b/, kindBy([[/: (?:secret .+ is not set$|no .+ secret is set on the node$|no token in secret )/, "could_not_start"]], "other")],
  // A script's own error or failed-test count: the user's script wrote it, and
  // secret values in it were masked before this point, as in its console output.
  [/^(Pre-request|Post-response) script\b/, kindBy([[/^\S+ script: \d+ of \d+ tests failed$/, "check"]], "script")],
  // A rerun refusing a seeded value names the placeholder and node, never the value.
  [RERUN_REFUSED, "could_not_start"],
  // A browser step's own diagnosis names the action and the locator as written; what the page showed is in the result's `browser`.
  [BROWSER_STEP_PREFIX, (error) => browserKind(error.slice(BROWSER_STEP_PREFIX.length).trimStart())],
  // An extractor verdict names variables and paths as written, never a value.
  [EXTRACTOR_MISS_PREFIX, "check"],
  // A responseSchemas verdict names only the status key; the violations are in the result's assertions.
  [/^Response does not match the schema for status (?:[1-5](?:\d\d|XX)|default)$/, "check"],
  // The executor's own timeout message carries no input, only the node's deadline.
  [/^Request timed out after \d+(\.\d+)?s$/, "timeout"],
]

/** Any other error, reduced to a class that cannot carry what the request sent or received. */
const CLASSES: readonly (readonly [Matcher, string, FailureKind])[] = [
  [HTTPS_DOWNGRADE_MESSAGE, HTTPS_DOWNGRADE_MESSAGE, "other"],
  [/redirect/i, "Redirect not followed", "other"],
  [/cancelled/i, "Cancelled", "other"],
  [/timeout|timed out|aborted/i, "Request timed out", "timeout"],
  // The class names itself, so that a stored error keeps its kind.
  [/url is required|failed to build request|not a requestable|^request configuration invalid$/i, "Request configuration invalid", "could_not_start"],
]

const RETRY_VERDICT = /^((?:Condition not met|Failed) after \d+ attempts)(?:: ([\s\S]*))?$/

/**
 * A Call Workflow verdict that carries a cause: the prefix names only the
 * target and the step that failed inside it, and the cause after it is that
 * step's own error, taken from the child's unsanitized result — so it is
 * classed like any other error. The lazy prefixes stop at the first separator,
 * so a name containing one moves text into the classed cause, never out of it.
 */
const SUB_WORKFLOW_CAUSE: readonly RegExp[] = [
  /^(Sub-workflow .+? failed at ".*?"): ([\s\S]*?)( \(\+\d+ more\))?$/,
  /^(Sub-workflow .+? failed): ([\s\S]*)$/,
]

function classify(raw: string): StoredError {
  const error = raw.startsWith(`Error: ${RERUN_REFUSED}`) ? raw.slice("Error: ".length) : raw
  // A retrying node's verdict carries only its attempt count; its cause is classed on its own.
  const retry = RETRY_VERDICT.exec(error)
  if (retry) {
    // Without a cause the last answer was a good one that did not meet the condition.
    if (retry[2] === undefined) return { text: retry[1]!, kind: "check" }
    const cause = classify(retry[2])
    return { text: `${retry[1]}: ${cause.text}`, kind: cause.kind }
  }
  for (const pattern of SUB_WORKFLOW_CAUSE) {
    const verdict = pattern.exec(error)
    if (verdict) return { text: `${verdict[1]!}: ${classify(verdict[2]!).text}${verdict[3] ?? ""}`, kind: "called_workflow" }
  }
  const diagnosis = DIAGNOSES.find(([matcher]) => matches(matcher, error))
  if (diagnosis !== undefined) return { text: error, kind: typeof diagnosis[1] === "string" ? diagnosis[1] : diagnosis[1](error) }
  const known = CLASSES.find(([matcher]) => matches(matcher, error))
  return known === undefined ? { text: "Node execution failed", kind: "other" } : { text: known[1], kind: known[2] }
}

/** An error reduced to what run history may keep. */
export function safeErrorClass(error: string): string {
  return classify(error).text
}

/** The kind of failure an error stands for, the same before and after `safeErrorClass`. */
export function errorKind(error: string): FailureKind {
  return classify(error).kind
}
