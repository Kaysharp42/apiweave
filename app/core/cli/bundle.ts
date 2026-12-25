import {
  RUN_BUNDLE_VERSION,
  RunBundleEvidenceSchema,
  RunBundleLoadSchema,
  RunBundleManifestSchema,
  RunBundleReportSchema,
  RunBundleRunSchema,
  RunBundleWorkflowSchema,
  type RunBundleEvidenceLevel,
  type RunBundleManifest,
  type RunBundleReport,
  type RunBundleRun,
} from "@shared/run-bundle/format"
import type { ProjectRunItem } from "@shared/types/ProjectRunItem"
import type { RunResult } from "@shared/types/RunResult"
import { RunFilmSchema } from "@shared/zod-schemas/RunFilmSchema"
import { compare } from "@shared/workspace-repo/format"
import type { ReportInput, SingleReportInput } from "../runner/reporters"
import { BundleFiles } from "./bundle_files"
import { evidenceFile, type Pictures } from "./bundle_evidence"
import { filmFiles } from "./bundle_films"
import { maskResult, type Mask } from "./bundle_mask"
import { callerOf, loadFile, runFile, workflowFile, type BundleRecords, type Callers, type RunPlace } from "./bundle_runs"
import { projectRunsOf, type PlannedWorkflow } from "./not_run"

/** What a run bundle says besides the results. Names in it may still hold a secret. */
export interface BundleFacts extends Pick<RunBundleManifest, "bundleId" | "generator" | "pipeline" | "context" | "options" | "outcome" | "masking">, Pick<RunBundleReport, "source" | "projects"> {
  /** Absent when the tests are not a workspace repository. */
  readonly workspace: NonNullable<RunBundleReport["workspace"]> | undefined
  /** `--bundle-evidence`. */
  readonly evidence: RunBundleEvidenceLevel
  /** The data rows the run was given; 0 when it had none. */
  readonly rows: number
}

/**
 * `--bundle`: one file with what the run produced. Only names and other text
 * are masked. A secret such as `pass` would otherwise rewrite the word
 * `passed`, and one such as `main` the branch that a later run is compared with.
 */
export async function writeBundle(target: string, input: ReportInput, plan: readonly PlannedWorkflow[], facts: BundleFacts, records: BundleRecords, mask: Mask): Promise<void> {
  const files = new BundleFiles()
  try {
    const pictures: Pictures = new Map()
    const explain = (id: string, results: readonly RunResult[]): void =>
      files.addJson(`evidence/${id}.json`, RunBundleEvidenceSchema.parse(evidenceFile(results, files, pictures, records.picture)))
    const totals = { runs: 0, steps: 0 }
    const hosts = new Map<string, number>()
    // A load run keeps its figures, not its runs.
    if (input.kind === "load") {
      const { loadRunId } = input.loadRun
      const firstFailures = Object.fromEntries(Object.entries(input.loadRun.firstFailures).map(([nodeId, result]) => [nodeId, maskResult(result, mask)]))
      files.addJson(`load/${loadRunId}.json`, RunBundleLoadSchema.parse(loadFile({ ...input.loadRun, firstFailures }, records, mask)))
      if (facts.evidence !== "none") explain(loadRunId, Object.values(firstFailures))
    } else {
      for (const run of runFiles(placesOf(input, facts.rows), facts.evidence, records, pictures, explain, mask)) {
        files.addJson(`runs/${run.runId}.json`, run)
        countRun(run, totals, hosts)
      }
    }
    for (const { workflowId, reason } of plan) {
      if (reason === null) files.addJson(`workflows/${workflowId}.json`, RunBundleWorkflowSchema.parse(workflowFile(records.workflow(workflowId)!)))
    }
    const films = filmFiles(startedRuns(input).map((run) => run.runId), { records, projectRuns: projectRunsOf(input), projects: facts.projects, pictures }, mask)
    for await (const film of films) files.addJson(`films/${film.id}.json`, RunFilmSchema.parse(film))
    files.addJson("report.json", RunBundleReportSchema.parse({ ...report(input, plan, facts, mask), hosts: mostUsed(hosts) }))
    const { counts, ...rest } = manifest(input, plan, facts, mask)
    await files.write(target, (listed) => RunBundleManifestSchema.parse({ ...rest, counts: { ...counts, ...totals }, files: listed }))
  } finally {
    files.remove()
  }
}

/** Every run, one at a time: together they may not fit in memory. `explain` is given the results of those whose evidence was asked for. */
function* runFiles(
  places: ReadonlyMap<string, RunPlace>,
  level: RunBundleEvidenceLevel,
  records: BundleRecords,
  pictures: Pictures,
  explain: (runId: string, results: readonly RunResult[]) => void,
  mask: Mask,
): Generator<RunBundleRun> {
  const callers: Callers = new Map()
  const explained = new Set<string>()
  for (const runId of records.runIds()) {
    const run = records.run(runId)!
    const calledBy = callerOf(run, callers)
    // What a failed run called belongs to its story, also when it passed itself.
    const isPartOfFailure = run.status !== "completed" || (calledBy !== null && explained.has(calledBy.runId))
    const isWanted = level === "all" || (level === "failed" && isPartOfFailure)
    if (isWanted) {
      explained.add(runId)
      explain(runId, run.results)
    }
    yield RunBundleRunSchema.parse(runFile(run, places.get(runId), calledBy, isWanted ? pictures : undefined, records, mask))
  }
}
/** Where each run stands that the invocation started itself: its project run and data row. */
function placesOf(input: ReportInput, rows: number): Map<string, RunPlace> {
  const places = new Map<string, RunPlace>()
  const place = (one: SingleReportInput, iteration: RunPlace["iteration"]): void => {
    if (one.kind === "run") places.set(one.run.runId, { projectRunId: null, iteration })
    else for (const { runId } of one.projectRun.items) if (runId !== null) places.set(runId, { projectRunId: one.projectRun.projectRunId, iteration })
  }
  if (input.kind === "iterations") input.iterations.forEach((one, index) => place(one, { index: index + 1, count: rows }))
  else if (input.kind === "projects") input.projects.forEach((one) => place(one, null))
  else if (input.kind !== "load") place(input, null)
  return places
}

function countRun(run: RunBundleRun, totals: { runs: number; steps: number }, hosts: Map<string, number>): void {
  totals.runs += 1
  totals.steps += run.steps.length
  for (const { host } of run.steps) if (host !== undefined) hosts.set(host, (hosts.get(host) ?? 0) + 1)
}

const mostUsed = (hosts: ReadonlyMap<string, number>): RunBundleReport["hosts"] =>
  [...hosts].map(([host, steps]) => ({ host, steps })).sort((left, right) => right.steps - left.steps || compare(left.host, right.host))

type WorkflowCounts = Omit<RunBundleManifest["counts"], "runs" | "steps">

function manifest(input: ReportInput, plan: readonly PlannedWorkflow[], facts: BundleFacts, mask: Mask): Omit<RunBundleManifest, "files" | "counts"> & { readonly counts: WorkflowCounts } {
  const { generator, pipeline, context, options, outcome, masking } = facts
  const { ci } = context
  const { selection, environment } = options
  return {
    format: "apiweave-run-bundle",
    version: RUN_BUNDLE_VERSION,
    requires: [],
    kind: "results",
    bundleId: facts.bundleId,
    createdAt: new Date().toISOString(),
    generator,
    pipeline,
    context: { ...context, ci: ci === null ? null : { ...ci, jobName: ci.jobName === null ? null : mask(ci.jobName), runner: ci.runner === null ? null : mask(ci.runner) } },
    options: {
      ...options,
      selection: { project: selection.project === null ? null : mask(selection.project), workflow: selection.workflow === null ? null : mask(selection.workflow) },
      environment: environment === null ? null : { ...environment, name: mask(environment.name) },
      overriddenVariables: options.overriddenVariables.map(mask),
    },
    outcome,
    evidence: facts.evidence,
    masking,
    counts: countWorkflows(input, plan),
  }
}

function report(input: ReportInput, plan: readonly PlannedWorkflow[], facts: BundleFacts, mask: Mask): Omit<RunBundleReport, "hosts"> {
  const { source, workspace, projects, rows } = facts
  return {
    kind: input.kind,
    title: mask(input.kind === "run" ? input.workflow?.name ?? input.run.workflowId : input.kind === "project" ? input.projectName : input.title),
    source,
    workspace: workspace === undefined ? null : { ...workspace, name: mask(workspace.name) },
    projects: projects.map((project) => ({ ...project, name: mask(project.name) })),
    plan: plan.map(({ workflowId, name, projectId, enabled, selected, reason }) => ({
      workflowId,
      name: mask(name),
      projectId,
      enabled,
      selected,
      state: reason === null ? "ran" : selected ? "not-run" : "not-selected",
      reason,
    })),
    projectRuns: projectRunsOf(input).map(({ projectRunId, projectId, status, startedAt, finishedAt, items }, index) => ({
      projectRunId,
      projectId,
      iteration: input.kind === "iterations" ? { index: index + 1, count: rows } : null,
      status,
      startedAt,
      finishedAt,
      items: items.map((item) => ({ ...item, workflowName: mask(item.workflowName) })),
    })),
    runIds: startedRuns(input).map((run) => run.runId),
    loadRunIds: input.kind === "load" ? [input.loadRun.loadRunId] : [],
  }
}

interface StartedRun {
  readonly runId: string
  readonly workflowId: string
  readonly status: ProjectRunItem["status"]
}

/** The runs the invocation started itself, in order; not those a workflow called. */
function startedRuns(input: ReportInput): readonly StartedRun[] {
  switch (input.kind) {
    case "run":
      return [input.run]
    case "project":
      return input.projectRun.items.flatMap(({ runId, workflowId, status }) => (runId === null ? [] : [{ runId, workflowId, status }]))
    case "iterations":
      return input.iterations.flatMap(startedRuns)
    case "projects":
      return input.projects.flatMap(startedRuns)
    case "load":
      return []
  }
}

/** Each workflow once: failed when one of its runs did, else cancelled when one was, else passed. */
function countWorkflows(input: ReportInput, plan: readonly PlannedWorkflow[]): WorkflowCounts {
  const statuses = new Map<string, Set<string>>()
  for (const { workflowId, status } of input.kind === "load" ? [input.loadRun] : startedRuns(input)) {
    const known = statuses.get(workflowId)
    if (known === undefined) statuses.set(workflowId, new Set([status]))
    else known.add(status)
  }
  const counts = { passed: 0, failed: 0, cancelled: 0, notRun: plan.filter(({ selected, reason }) => selected && reason !== null).length }
  for (const seen of statuses.values()) {
    if (seen.has("failed")) counts.failed += 1
    else if (seen.size === 1 && seen.has("completed")) counts.passed += 1
    else counts.cancelled += 1
  }
  return { workflows: counts.passed + counts.failed + counts.cancelled + counts.notRun, ...counts }
}

/** The values masked and the ones too short to be, for the manifest. */
export function maskingFacts(secrets: Iterable<string>, shortest: number): RunBundleManifest["masking"] {
  const values = [...secrets]
  return { version: 1, secrets: values.length, unmaskedShortSecrets: values.filter((value) => value !== "" && value.length < shortest).length }
}
