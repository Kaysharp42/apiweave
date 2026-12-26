import { z } from "zod"
import { LoadRunSchema } from "../zod-schemas/LoadRunSchema"
import { OpenApiNodeMetaSchema } from "../zod-schemas/OpenApiNodeMetaSchema"
import { ProjectRunItemSchema } from "../zod-schemas/ProjectRunItemSchema"
import { ProjectRunSchema } from "../zod-schemas/ProjectRunSchema"
import { RunIterationSchema } from "../zod-schemas/RunIterationSchema"
import { RunResultSchema } from "../zod-schemas/RunResultSchema"
import { RunSchema } from "../zod-schemas/RunSchema"
import { TimestampSchema } from "../zod-schemas/TimestampSchema"
import { RunFilmSchema } from "../zod-schemas/RunFilmSchema"
import { WorkflowEdgeSchema } from "../zod-schemas/WorkflowEdgeSchema"

/**
 * The run bundle: one gzip-compressed tar file with what a CLI run produced,
 * documented in docs/reference/run-bundle.md. `manifest.json` comes first and
 * lists every other file. Adding an optional field or file keeps the version;
 * removing, renaming or changing the meaning of one needs a new version. So a
 * reader ignores the fields it does not know.
 */
export const RUN_BUNDLE_VERSION = 1

/**
 * `schema` with every object in it ignoring fields it does not know. Many of
 * them come from the app's own schemas, which refuse such a field.
 */
function tolerant<Schema extends z.ZodType>(schema: Schema): Schema {
  const def = { ...schema._zod.def } as unknown as Record<string, unknown>
  if (def["type"] === "object") {
    // Only what refuses is relaxed: a loose object keeps what it does not know.
    if ((def["catchall"] as z.ZodType | undefined)?._zod.def.type === "never") def["catchall"] = undefined
    def["shape"] = Object.fromEntries(Object.entries(def["shape"] as z.ZodRawShape).map(([key, value]) => [key, tolerant(value as z.ZodType)]))
  }
  for (const key of ["element", "valueType", "innerType"]) if (def[key]) def[key] = tolerant(def[key] as z.ZodType)
  if (def["options"] && def["type"] === "union") def["options"] = (def["options"] as z.ZodType[]).map(tolerant)
  return schema.clone(def as unknown as Schema["_zod"]["def"])
}

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)
const CountSchema = z.number().int().nonnegative()
/** What nobody stated is null, never guessed. */
const StatedSchema = z.string().min(1).nullable()

/** Complete paths only: whoever unpacks a bundle can refuse anything else. */
const BundlePathSchema = z.string().regex(/^(?:(?:report|(?:runs|films|evidence|load|workflows)\/[A-Za-z0-9_][A-Za-z0-9_-]{0,63})\.json|blobs\/[0-9a-f]{64})$/)

/** Whether an id can name a file of a bundle. */
export const fitsBundle = (id: string): boolean => BundlePathSchema.safeParse(`workflows/${id}.json`).success

const PipelineSchema = z.object({
  /** Joins the bundles of one CI run. */
  key: z.string().min(1).max(500),
  /** Which run of the same CI run this is, from 1. */
  attempt: z.number().int().positive(),
  /** A label: it does not say which tests ran. */
  shard: z.object({ index: z.number().int().positive(), total: z.number().int().positive() }),
})

const ContextSchema = z.object({
  /** The software under test. `mergeCommit` is the temporary merge CI built for a pull request. */
  code: z.object({
    repository: StatedSchema,
    commit: StatedSchema,
    branch: StatedSchema,
    mergeCommit: StatedSchema,
    buildDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/).nullable(),
  }),
  tests: z.object({ repository: StatedSchema, commit: StatedSchema, branch: StatedSchema }),
  pullRequest: z
    .object({
      number: z.number().int().positive(),
      targetBranch: StatedSchema,
      headCommit: StatedSchema,
      /** Null when CI does not say. */
      fork: z.boolean().nullable(),
    })
    .nullable(),
  trigger: z.enum(["push", "pull-request", "schedule", "manual", "runner", "other"]),
  /** Null outside CI. */
  ci: z
    .object({ system: z.string().min(1), runId: StatedSchema, jobId: StatedSchema, jobName: StatedSchema, url: StatedSchema, runner: StatedSchema })
    .nullable(),
})

export const RunBundleEvidenceLevelSchema = z.enum(["all", "failed", "none"])

export const RunBundleManifestSchema = z.object({
  format: z.literal("apiweave-run-bundle"),
  version: z.literal(RUN_BUNDLE_VERSION),
  /** Names of fields a reader must understand, or else refuse the bundle. */
  requires: z.array(z.string()),
  kind: z.literal("results"),
  bundleId: z.string().length(26),
  createdAt: TimestampSchema,
  generator: z.object({
    name: z.string(),
    version: z.string(),
    node: z.string(),
    os: z.string(),
    browsers: z.array(z.object({ name: z.string(), version: z.string() })),
  }),
  pipeline: PipelineSchema,
  context: ContextSchema,
  /** The options that change what the results mean. */
  options: z.object({
    selection: z.object({ project: z.string().nullable(), workflow: z.string().nullable() }),
    environment: z.object({ id: z.string(), name: z.string() }).nullable(),
    contract: z.enum(["off", "warn", "fail"]).nullable(),
    updateSnapshots: z.boolean(),
    insecure: z.boolean(),
    bail: z.boolean(),
    /** Names only. */
    overriddenVariables: z.array(z.string()),
    browser: z.string().nullable(),
  }),
  outcome: z.object({ status: z.enum(["passed", "failed", "cancelled"]), exitCode: z.union([z.literal(0), z.literal(1)]) }),
  /** Of which runs the evidence and pictures were asked for. */
  evidence: RunBundleEvidenceLevelSchema,
  masking: z.object({ version: z.literal(1), secrets: CountSchema, unmaskedShortSecrets: CountSchema }),
  /** By workflow: one that ran several times passed only when every run did. `notRun` are the chosen ones that never ran. */
  counts: z.object({
    workflows: CountSchema,
    passed: CountSchema,
    failed: CountSchema,
    cancelled: CountSchema,
    notRun: CountSchema,
    /** The files in `runs/`, and the steps in them. */
    runs: CountSchema,
    steps: CountSchema,
  }),
  files: z.array(z.object({ path: BundlePathSchema, size: CountSchema, sha256: Sha256Schema, mediaType: z.string() })),
})

export const RunBundleReportSchema = tolerant(z.object({
  kind: z.enum(["run", "project", "iterations", "projects", "load"]),
  title: z.string(),
  source: z.enum(["repository", "workflow-export", "project-bundle", "postman"]),
  /** Null when the tests are not a workspace repository: ids then hold for this file only. */
  workspace: z.object({ id: z.string(), name: z.string(), formatVersion: z.number().int() }).nullable(),
  projects: z.array(z.object({ projectId: z.string(), name: z.string() })),
  /** Every workflow of the source, whether it ran or not. */
  plan: z.array(
    z.object({
      workflowId: z.string(),
      name: z.string(),
      projectId: z.string().nullable(),
      enabled: z.boolean(),
      /** Whether this run was meant to run it. One that only ran because another called it was not. */
      selected: z.boolean(),
      state: z.enum(["ran", "not-run", "not-selected"]),
      /** Null when it ran. */
      reason: z.enum(["disabled", "no-project", "filtered", "earlier-failure", "bail", "cancelled"]).nullable(),
    }),
  ),
  projectRuns: z.array(
    ProjectRunSchema.pick({ projectRunId: true, projectId: true, status: true, startedAt: true, finishedAt: true }).extend({
      iteration: RunIterationSchema.pick({ index: true, count: true }).nullable(),
      items: z.array(ProjectRunItemSchema),
    }),
  ),
  /** The runs that were started directly, in order. */
  runIds: z.array(z.string()),
  loadRunIds: z.array(z.string()),
  /** The systems the steps called or whose pages they showed, the most used first. */
  hosts: z.array(z.object({ host: z.string(), steps: CountSchema })),
}))

/** One step of a run. No body, header, query value or page text. A field that does not apply is absent. */
const StepSchema = z.object({
  nodeId: z.string(),
  name: z.string(),
  type: z.string(),
  /** `skipped` is also a step that never finished; `error` then says so. */
  status: z.enum(["passed", "failed", "skipped"]),
  startedAt: TimestampSchema.nullable(),
  durationMs: CountSchema,
  error: z.string().nullable(),
  /** Null unless it failed. */
  failureKind: z
    .enum(["status", "check", "no_answer", "timeout", "element_not_found", "element_not_ready", "page", "script", "called_workflow", "could_not_start", "other"])
    .nullable(),
  method: z.string().optional(),
  /** Of the request, or of the page a browser step ended on. */
  host: z.string().optional(),
  path: z.string().optional(),
  /** Decoded, each once, sorted. Empty when none was sent, absent when it is not known. */
  queryNames: z.array(z.string()).optional(),
  queryNamesHidden: CountSchema.optional(),
  statusCode: z.number().int().optional(),
  /** Requests sent, for a step that may retry. */
  attempts: CountSchema.optional(),
  checks: z.object({ passed: CountSchema, failed: CountSchema, skipped: CountSchema }),
  /** The check against the API description. `checked` is false when no answer or no schema was there to compare. */
  contract: z.object({ mode: z.enum(["warn", "fail"]), checked: z.boolean(), violations: CountSchema }).optional(),
  warnings: CountSchema,
  openapi: OpenApiNodeMetaSchema.omit({ definitionSpecUrl: true, sourceUiUrl: true }).optional(),
  /** The runs it started, in order. */
  calls: z.array(z.string()).optional(),
  /** Of a browser step: whether the bundle has its picture, or why not. */
  screenshot: z.enum(["kept", "not_asked", "limit", "not_possible"]).optional(),
  /** The same for its moving pictures. */
  footage: z.enum(["kept", "not_asked", "secret_on_page", "nothing_moved", "limit", "not_possible"]).optional(),
})

/** A text of more than 16 KB, kept as `blobs/<sha256>`. */
const BodySchema = z.object({ blob: Sha256Schema, size: CountSchema, mediaType: z.string(), truncated: z.boolean() })

/**
 * `evidence/<runId>.json`: by node id, what the step sent, got and saw, as run
 * history stores it. A long body or page snapshot is apart, and absent from
 * where it was. The artifact ids of a browser step are hashes of blobs.
 */
export const RunBundleEvidenceSchema = tolerant(z.record(
  z.string(),
  RunResultSchema.pick({
    request: true,
    response: true,
    attempts: true,
    assertions: true,
    scripts: true,
    extractorOutcomes: true,
    sentCookies: true,
    secretRefs: true,
    unresolvedPlaceholders: true,
    expectedStatus: true,
    browser: true,
  }).extend({ requestBody: BodySchema.optional(), responseBody: BodySchema.optional(), ariaSnapshot: BodySchema.optional() }),
))

/** `runs/<runId>.json`: one run, also of a workflow that another one called. */
export const RunBundleRunSchema = tolerant(RunSchema.pick({ runId: true, workflowId: true, status: true }).extend({
  workflowName: z.string(),
  projectId: z.string().nullable(),
  environmentName: z.string().nullable(),
  startedAt: TimestampSchema.nullable(),
  completedAt: TimestampSchema.nullable(),
  durationMs: CountSchema.nullable(),
  error: z.string().nullable(),
  failureMessage: z.string().nullable(),
  failedNodes: z.array(z.string()),
  /** That of the first failed step. */
  failureKind: StepSchema.shape.failureKind,
  /** Both null for a called run: they are those of the run it was called from. */
  projectRunId: z.string().nullable(),
  iteration: RunIterationSchema.pick({ index: true, count: true }).nullable(),
  /**
   * `item` counts the items of a for-each from 0, else null. `nodeId` is null
   * for a call that was stopped: `runId` is then the run the calls began with.
   */
  calledBy: z.object({ runId: z.string(), nodeId: z.string().nullable(), item: CountSchema.nullable() }).nullable(),
  secretNames: z.array(z.string()),
  steps: z.array(StepSchema),
}))

/** `load/<loadRunId>.json`: the figures, and the first failure of each node as a step. */
export const RunBundleLoadSchema = tolerant(LoadRunSchema.omit({ workspaceId: true, firstFailures: true }).extend({ firstFailures: z.record(z.string(), StepSchema) }))

/** `films/<id>.json`: a run or a project run as a list of steps. */
export const RunBundleFilmSchema = tolerant(RunFilmSchema)

/**
 * `workflows/<workflowId>.json`: the fields of a workspace repository's file.
 * Looser than that one, because a masked value need not fit its field.
 */
export const RunBundleWorkflowSchema = tolerant(z.object({
  workflowId: z.string(),
  projectId: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  selectedEnvironmentId: z.string().nullable(),
  browser: z.record(z.string(), z.json()).optional(),
  canvasLayout: z.json(),
  tags: z.array(z.string()),
  variables: z.record(z.string(), z.json()),
  nodes: z.array(z.looseObject({ nodeId: z.string(), type: z.string(), label: z.string().nullish(), config: z.record(z.string(), z.json()).optional() })),
  edges: z.array(WorkflowEdgeSchema),
  nodeTemplates: z.array(z.json()),
}))

export type RunBundleManifest = z.infer<typeof RunBundleManifestSchema>
export type RunBundleReport = z.infer<typeof RunBundleReportSchema>
export type RunBundleEvidenceLevel = z.infer<typeof RunBundleEvidenceLevelSchema>
export type RunBundleBody = z.infer<typeof BodySchema>
export type RunBundleEvidence = z.infer<typeof RunBundleEvidenceSchema>
export type RunBundleStep = z.infer<typeof StepSchema>
export type RunBundleRun = z.infer<typeof RunBundleRunSchema>
export type RunBundleLoad = z.infer<typeof RunBundleLoadSchema>
export type RunBundleWorkflow = z.infer<typeof RunBundleWorkflowSchema>
