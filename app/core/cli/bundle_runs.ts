import { containsCredentialMaterial } from "@shared/credentials/credentials"
import { extractorWarnings } from "@shared/extractors/extractorWarnings"
import type { RunBundleLoad, RunBundleRun, RunBundleStep } from "@shared/run-bundle/format"
import type { ContractMode } from "@shared/types/ContractMode"
import type { LoadRun } from "@shared/types/LoadRun"
import type { Run } from "@shared/types/Run"
import type { RunResult } from "@shared/types/RunResult"
import type { Workflow } from "@shared/types/Workflow"
import { OpenApiNodeMetaSchema } from "@shared/zod-schemas/OpenApiNodeMetaSchema"
import { stableJson } from "@shared/workspace-repo/format"
import { SCREENSHOT_TOO_LARGE_NOTE } from "../runner/browser/capture"
import { effectiveContract } from "../runner/executor"
import { failureKind, field, reachedSteps, type ReachedStep } from "../runner/reporters"
import { executedStep, stepName } from "../services/run_film_steps"
import { SECRET_PLACEHOLDER } from "../services/secret_utils"
import { repoWorkflowDocument } from "../services/workspace_repo_format"
import type { LoadPicture, Pictures } from "./bundle_evidence"
import type { Mask } from "./bundle_mask"

/** What a run left behind, as the bundle reads it back: masked, but for ids and fixed words. */
export interface BundleRecords {
  /** `--contract`. */
  readonly contract: ContractMode | undefined
  /** Every run, called ones and data rows included, the oldest first. */
  readonly runIds: () => readonly string[]
  readonly run: (runId: string) => Run | undefined
  /** As it is in its file: with its own environment, whatever `--var` did. */
  readonly workflow: (workflowId: string) => Workflow | undefined
  readonly environmentName: (environmentId: string | null) => string | null
  readonly picture: LoadPicture
  /** Why a step of a recorded run has no footage, when the recorder could say. */
  readonly footageSkipped: (runId: string, nodeId: string) => "secret_on_page" | "nothing_moved" | "limit" | undefined
}

/** Where a run the invocation started itself stands in it. */
export type RunPlace = Pick<RunBundleRun, "projectRunId" | "iteration">

type CalledBy = RunBundleRun["calledBy"]

/** The step that started each called run, by the id of the called run. */
export type Callers = Map<string, NonNullable<CalledBy>>

/** The step that called `run`. A run comes after the one that called it, which has put it in `callers` by then. */
export function callerOf(run: Run, callers: Callers): CalledBy {
  for (const result of run.results) {
    for (const call of callsOf(result)) callers.set(call.runId, { runId: run.runId, nodeId: result.nodeId, item: call.item })
  }
  return callers.get(run.runId) ?? firstCaller(run)
}

/** `runs/<runId>.json`. `pictures` are those the bundle holds of it; undefined when they were not asked for. */
export function runFile(run: Run, place: RunPlace | undefined, calledBy: CalledBy, pictures: Pictures | undefined, records: BundleRecords, mask: Mask): RunBundleRun {
  const workflow = records.workflow(run.workflowId)
  const steps = stepsOf(run, workflow, records.contract, pictures, mask, (nodeId) => records.footageSkipped(run.runId, nodeId))
  return {
    runId: run.runId,
    workflowId: run.workflowId,
    workflowName: workflow?.name ?? run.workflowId,
    projectId: orNull(workflow?.collectionId),
    environmentName: records.environmentName(orNull(run.selectedEnvironmentId)),
    status: run.status,
    startedAt: orNull(run.startedAt),
    completedAt: orNull(run.completedAt),
    durationMs: orNull(run.duration),
    error: orNull(run.error),
    failureMessage: orNull(run.failureMessage),
    failedNodes: run.failedNodes ?? [],
    failureKind: orNull(steps.find((step) => step.status === "failed")?.failureKind),
    ...(place ?? { projectRunId: null, iteration: null }),
    calledBy,
    secretNames: mask([...new Set((run.resolvedSecrets ?? []).map((secret) => secret.name))].sort()),
    steps,
  }
}

const orNull = <T>(value: T | null | undefined): T | null => value ?? null

/** A call that was stopped is in no step. The run then only knows the one its chain of calls began with. */
function firstCaller({ startedBy }: Run): CalledBy {
  return startedBy?.kind === "call" ? { runId: startedBy.parentRunId, nodeId: null, item: null } : null
}

/** `load/<loadRunId>.json`. */
export function loadFile({ workspaceId: _, firstFailures, ...loadRun }: LoadRun, { workflow, contract }: BundleRecords, mask: Mask): RunBundleLoad {
  const ran = workflow(loadRun.workflowId)
  return {
    ...loadRun,
    settings: { ...loadRun.settings, thresholds: mask(loadRun.settings.thresholds) },
    breachedThresholds: mask(loadRun.breachedThresholds),
    nodeStats: loadRun.nodeStats.map((stats) => ({ ...stats, label: mask(stats.label) })),
    firstFailures: Object.fromEntries(
      Object.entries(firstFailures).flatMap(([nodeId, result]) => stepsOf({ runId: "", results: [result], nodeStatuses: {} }, ran, contract, undefined, mask).map((step) => [nodeId, step])),
    ),
  }
}

/**
 * `workflows/<workflowId>.json`: the workflow in the repository's own format.
 * Its hash answers whether a test changed, so equal content must give equal
 * bytes: keys are sorted, and what `--var` changed is not in it.
 */
export function workflowFile(workflow: Workflow): unknown {
  return JSON.parse(stableJson(repoWorkflowDocument({ ...workflow, projectId: workflow.collectionId ?? null })))
}

function stepsOf(
  run: Pick<Run, "runId" | "results" | "nodeStatuses">,
  workflow: Workflow | undefined,
  contract: ContractMode | undefined,
  pictures: Pictures | undefined,
  mask: Mask,
  skipped?: (nodeId: string) => RunBundleStep["footage"],
): RunBundleStep[] {
  return reachedSteps(run, workflow ?? null).map((step): RunBundleStep => {
    const { nodeId, node, type, outcome, result, message } = step
    // The film's own account of the step, so that both count the same checks.
    const told = result === undefined ? undefined : executedStep(run, result, node)
    const checked = (wanted: "passed" | "failed" | "skipped"): number => told?.checks.filter((check) => check.outcome === wanted).length ?? 0
    return {
      nodeId,
      name: mask(told?.name ?? stepName(node, nodeId)),
      type,
      status: outcome,
      startedAt: result?.startedAt ?? null,
      durationMs: result?.duration ?? 0,
      error: mask(message),
      failureKind: outcome === "failed" ? failureKind(result) : null,
      ...addressOf(type, result, mask),
      ...(told?.statusCode == null ? {} : { statusCode: told.statusCode }),
      ...(result?.attempts === undefined ? {} : { attempts: result.attempts.length }),
      checks: { passed: checked("passed"), failed: checked("failed"), skipped: checked("skipped") },
      ...contractOf(step, contract),
      warnings: outcome === "passed" ? warningsOf(result) : 0,
      ...openapiOf(node, mask),
      ...(result?.subWorkflow === undefined ? {} : { calls: callsOf(result).map((call) => call.runId) }),
      ...(result?.browser === undefined ? {} : { screenshot: screenshotOf(result.browser, pictures), footage: footageOf(result.browser, pictures, skipped?.(nodeId)) }),
    }
  })
}

type Address = Pick<RunBundleStep, "method" | "host" | "path" | "queryNames" | "queryNamesHidden">

/** Where the request went, or the page a browser step ended on. Never a query value. */
function addressOf(type: string, result: RunResult | undefined, mask: Mask): Address {
  const page = result?.browser?.url
  const url = page ?? field(result?.request, "url")
  if (typeof url !== "string") return {}
  const [, host, path = ""] = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/?#]*@)?([^/?#]+)([^?#]*)/i.exec(url) ?? []
  if (host === undefined || url.startsWith("about:")) return {}
  const method = field(result?.request, "method")
  return {
    ...(page === undefined && typeof method === "string" ? { method: method.toUpperCase() } : {}),
    host: mask(host),
    ...(type === "grpc" ? {} : { path: mask(path || "/") }),
    ...(type === "http-request" ? queryNamesOf(url, mask) : {}),
  }
}

const MAX_QUERY_NAMES = 100
const MAX_QUERY_NAME_LENGTH = 100

/**
 * The names of the query parameters of an address, never their values. What
 * may not be a name at all, or may name a person or a secret, is only counted.
 */
export function queryNamesOf(url: string, mask: Mask): { queryNames: string[]; queryNamesHidden: number } {
  const parts = (/\?([^#]*)/.exec(url)?.[1] ?? "").split("&").filter((part) => part !== "")
  const names = parts.map((part) => publicName(part, mask))
  const known = [...new Set(names.filter((name) => name !== undefined))].sort()
  return {
    queryNames: known.slice(0, MAX_QUERY_NAMES),
    queryNamesHidden: names.filter((name) => name === undefined).length + Math.max(0, known.length - MAX_QUERY_NAMES),
  }
}

function publicName(part: string, mask: Mask): string | undefined {
  const [raw, value] = part.split("=", 2) as [string, string | undefined]
  // Without a `=` it may be a token, and nobody can tell.
  if (value === undefined) return undefined
  let name: string
  try {
    name = decodeURIComponent(raw.replace(/\+/g, " "))
  } catch {
    return undefined
  }
  const isPublic = name !== "" && name.length <= MAX_QUERY_NAME_LENGTH && !name.includes("@") && !name.includes(SECRET_PLACEHOLDER) && mask(name) === name
  return isPublic && !containsCredentialMaterial(name) ? name : undefined
}

function contractOf({ type, node, result }: ReachedStep, override: ContractMode | undefined): Pick<RunBundleStep, "contract"> {
  if (type !== "http-request") return {}
  const mode = effectiveContract(node?.config, override)
  if (mode === "off") return {}
  // An http-request step has no other rules than the contract's.
  const rules = result?.assertions ?? []
  const violations = rules.reduce((sum, rule) => sum + (rule.outcome === "fail" ? Math.max(1, rule.schemaErrors?.length ?? 0) : 0), 0)
  return { contract: { mode, checked: rules.length > 0, violations } }
}

/** An API description's own addresses may be internal, and nobody needs them to match an endpoint. */
const PublicOpenApiMeta = OpenApiNodeMetaSchema.omit({ definitionSpecUrl: true, sourceUiUrl: true }).strip()

/** Which operation of an API description the step was imported from. */
function openapiOf(node: ReachedStep["node"], mask: Mask): Pick<RunBundleStep, "openapi"> {
  const meta = PublicOpenApiMeta.safeParse(field(node?.config, "openapiMeta")).data
  if (meta === undefined) return {}
  const { source, method, fingerprint, ...names } = meta
  return { openapi: { source, method, fingerprint, ...mask(names) } }
}

/** Whether the bundle has the picture of a browser step, or why not. */
function screenshotOf({ screenshotArtifactId, evidenceNote }: NonNullable<RunResult["browser"]>, pictures: Pictures | undefined): NonNullable<RunBundleStep["screenshot"]> {
  if (pictures === undefined) return "not_asked"
  if (screenshotArtifactId !== undefined && pictures.has(screenshotArtifactId)) return "kept"
  return evidenceNote?.includes(SCREENSHOT_TOO_LARGE_NOTE) === true ? "limit" : "not_possible"
}

/** The same for its moving pictures. */
function footageOf({ footageArtifactId }: NonNullable<RunResult["browser"]>, pictures: Pictures | undefined, skipped: RunBundleStep["footage"]): NonNullable<RunBundleStep["footage"]> {
  if (pictures === undefined) return "not_asked"
  if (footageArtifactId !== undefined && pictures.has(footageArtifactId)) return "kept"
  return skipped ?? "not_possible"
}

/** The runs a step started: its one call, or one for each item. */
function callsOf({ subWorkflow }: RunResult): { readonly runId: string; readonly item: number | null }[] {
  const calls = [{ runId: subWorkflow?.runId, item: null }, ...(subWorkflow?.forEach?.iterations ?? []).map(({ runId, index }) => ({ runId, item: index }))]
  return calls.flatMap(({ runId, item }) => (runId === undefined ? [] : [{ runId, item }]))
}

/** What a step that passed should still be looked at for: a contract that did not hold, a value not found, a warning in a called workflow, something a redirect left behind. */
function warningsOf(result: RunResult | undefined): number {
  const broken = (result?.assertions ?? []).filter((rule) => rule.outcome === "fail").length
  const inCalled = result?.subWorkflow?.warningCount === undefined ? 0 : 1
  return broken + extractorWarnings(result?.extractorOutcomes).length + inCalled + (result?.redirectWarning === undefined ? 0 : 1)
}
