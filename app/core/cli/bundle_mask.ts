import type { JsonValue } from "@shared/types/JsonValue"
import type { Run } from "@shared/types/Run"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import { field } from "../runner/reporters"
import { SECRET_PLACEHOLDER } from "../services/secret_utils"

/** Replaces every secret the CLI was given in every text of a value. */
export type Mask = <T>(value: T) => T

/*
 * What goes into a bundle is masked here, before anything is built from it: a
 * film shortens what it quotes, and half a secret would not be found
 * afterwards. Only text a person or a tested system wrote is touched. A secret
 * such as `passed` must not turn a status into `<SECRET>`, or an id into one
 * that fits nothing.
 */

/** A workflow with no secret in what a person wrote into it. */
export function maskWorkflow(workflow: Workflow, mask: Mask): Workflow {
  // As a body: the masker then also finds a secret that is a number.
  const data = <T>(value: T): T => mask({ body: value }).body
  return {
    ...workflow,
    name: mask(workflow.name),
    description: mask(workflow.description),
    tags: mask(workflow.tags),
    variables: data(workflow.variables),
    nodes: workflow.nodes.map((node) => ({ ...node, label: mask(node.label), config: data(node.config) }) as Workflow["nodes"][number]),
    edges: workflow.edges.map((edge) => ({ ...edge, label: mask(edge.label) })),
    nodeTemplates: data(workflow.nodeTemplates),
  }
}

/**
 * A stored run, masked once more. While it ran only the secrets it looked up
 * were known: one that was typed into a workflow instead is still in it.
 */
export function maskRun(run: Run, mask: Mask): Run {
  return {
    ...run,
    error: mask(run.error),
    failureMessage: mask(run.failureMessage),
    nodeStatuses: Object.fromEntries(Object.entries(run.nodeStatuses).map(([nodeId, entry]) => [nodeId, maskMessage(entry, mask)])),
    results: run.results.map((result) => maskResult(result, mask)),
  }
}

function maskMessage(entry: JsonValue, mask: Mask): JsonValue {
  const message = field(entry, "message")
  return typeof message === "string" ? { ...(entry as Record<string, JsonValue>), message: mask(message) } : entry
}

export function maskResult(result: RunResult, mask: Mask): RunResult {
  const { assertions, scripts, extractorOutcomes, sentCookies, subWorkflow, browser } = result
  return {
    ...result,
    // Masked under its name, which tells the masker that a number in `request.body` is a size.
    request: mask({ request: result.request }).request,
    response: hideSetCookies(mask(result.response)),
    error: mask(result.error),
    attempts: result.attempts?.map((attempt) => ({ ...attempt, ...optional("error", mask(attempt.error)) })),
    secretRefs: mask(result.secretRefs),
    unresolvedPlaceholders: mask(result.unresolvedPlaceholders),
    assertions: assertions?.map((rule) => ({ ...rule, path: mask(rule.path), ...optional("detail", mask(rule.detail)), ...optional("schemaErrors", mask(rule.schemaErrors)) })),
    scripts: scripts?.map((script) => ({ ...script, logs: mask(script.logs), tests: mask(script.tests), ...optional("error", mask(script.error)) })),
    extractorOutcomes: extractorOutcomes?.map((outcome) => ({ ...outcome, variableName: mask(outcome.variableName), path: mask(outcome.path) })),
    sentCookies: sentCookies?.map((cookie) => ({ ...cookie, name: mask(cookie.name) })),
    subWorkflow: subWorkflow && { ...subWorkflow, outputVariableNames: mask(subWorkflow.outputVariableNames), ...optional("workflowName", mask(subWorkflow.workflowName)) },
    browser: browser && maskPage(browser, mask),
  }
}

/**
 * A response with the value of every cookie it sets hidden, in its headers and
 * in gRPC trailers. A bundle is passed on; names and attributes say enough.
 */
function hideSetCookies(response: RunResult["response"]): RunResult["response"] {
  const hidden = (["headers", "trailers"] as const).flatMap((part) => {
    const headers = field(response, part)
    if (typeof headers !== "object" || headers === null) return []
    return [[part, Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, name.toLowerCase() === "set-cookie" ? hideCookieLines(value) : value]))] as const]
  })
  return hidden.length === 0 ? response : { ...(response as Record<string, JsonValue>), ...Object.fromEntries(hidden) }
}

/** An HTTP result keeps one cookie on each line (`toHeaderRecord`). */
function hideCookieLines(value: unknown): string {
  return typeof value === "string" ? value.split("\n").map(hideCookieValue).join("\n") : SECRET_PLACEHOLDER
}

/**
 * `name=value; attributes` without the value. All of a line that does not read
 * as one cookie is hidden: gRPC joins metadata with commas, and a comma that is
 * not the one of an `Expires` date may start a second cookie.
 */
function hideCookieValue(line: string): string {
  if (line === "") return line
  const end = line.indexOf(";")
  const attributes = end < 0 ? "" : line.slice(end)
  const [, name, value = ""] = /^([^=;,\s"]+=)(.*)$/.exec(end < 0 ? line : line.slice(0, end)) ?? []
  // A quote that does not close before the first `;` leaves a part of the value among the attributes.
  const unreadable = name === undefined || (value.startsWith(`"`) && !/^".*"$/.test(value)) ||
    attributes.replace(/;\s*expires\s*=\s*[a-z]+,/gi, "").includes(",")
  if (unreadable) return SECRET_PLACEHOLDER
  // An empty value deletes the cookie: there is nothing to hide, and a reader needs to see it.
  return value === "" || value === `""` ? line : `${name}${SECRET_PLACEHOLDER}${attributes}`
}

type Page = NonNullable<RunResult["browser"]>

function maskPage({ action, screenshotArtifactId, footageArtifactId, ...texts }: Page, mask: Mask): Page {
  return { action, ...optional("screenshotArtifactId", screenshotArtifactId), ...optional("footageArtifactId", footageArtifactId), ...mask(texts) }
}

function optional<K extends string, T>(key: K, value: T | undefined): { [P in K]?: T } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: T })
}
