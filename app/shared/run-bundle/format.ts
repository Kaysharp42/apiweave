import { z } from "zod"
import { ProjectRunItemSchema } from "../zod-schemas/ProjectRunItemSchema"
import { ProjectRunSchema } from "../zod-schemas/ProjectRunSchema"
import { RunIterationSchema } from "../zod-schemas/RunIterationSchema"
import { TimestampSchema } from "../zod-schemas/TimestampSchema"

/**
 * The run bundle: one gzip-compressed tar file with what a CLI run produced,
 * documented in docs/reference/run-bundle.md. `manifest.json` comes first and
 * lists every other file. Adding an optional field or file keeps the version;
 * removing, renaming or changing the meaning of one needs a new version.
 */
export const RUN_BUNDLE_VERSION = 1

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)
const CountSchema = z.number().int().nonnegative()
/** What nobody stated is null, never guessed. */
const StatedSchema = z.string().min(1).nullable()

/** Complete paths only: whoever unpacks a bundle can refuse anything else. */
const BundlePathSchema = z.string().regex(/^report\.json$/)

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
  evidence: z.enum(["all", "failed", "none"]),
  masking: z.object({ version: z.literal(1), secrets: CountSchema, unmaskedShortSecrets: CountSchema }),
  /** By workflow: one that ran several times passed only when every run did. `notRun` are the chosen ones that never ran. */
  counts: z.object({ workflows: CountSchema, passed: CountSchema, failed: CountSchema, cancelled: CountSchema, notRun: CountSchema }),
  files: z.array(z.object({ path: BundlePathSchema, size: CountSchema, sha256: Sha256Schema, mediaType: z.string() })),
})

export const RunBundleReportSchema = z.object({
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
})

export type RunBundleManifest = z.infer<typeof RunBundleManifestSchema>
export type RunBundleReport = z.infer<typeof RunBundleReportSchema>
