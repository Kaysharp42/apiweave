import { status as grpcStatus } from "@grpc/grpc-js"
import { z } from "zod"
import type { RunEvent } from "@shared/types/RunProgressEvent"
import type { RunResult } from "@shared/types/RunResult"
import type { SentFormField } from "@shared/types/SentFormField"
import type { SentRequest } from "@shared/types/SentRequest"
import type { SoapFault } from "@shared/types/SoapFault"
import { BrowserNodeDataSchema } from "@shared/zod-schemas/BrowserNodeDataSchema"
import { BrowserStepResultSchema } from "@shared/zod-schemas/BrowserStepResultSchema"
import { HttpMethodSchema } from "@shared/zod-schemas/HttpMethodSchema"
import { LoadNodeStatsSchema } from "@shared/zod-schemas/LoadNodeStatsSchema"
import { LoadRunSchema } from "@shared/zod-schemas/LoadRunSchema"
import { ProjectRunSchema } from "@shared/zod-schemas/ProjectRunSchema"
import { RunnerNodeStatusSchema } from "@shared/zod-schemas/RunnerNodeStatusSchema"
import { RunResultSchema } from "@shared/zod-schemas/RunResultSchema"
import { RunSchema } from "@shared/zod-schemas/RunSchema"
import { TimestampSchema } from "@shared/zod-schemas/TimestampSchema"
import { WorkflowNodeSchema } from "@shared/zod-schemas/WorkflowNodeSchema"
import { WorkflowSchema } from "@shared/zod-schemas/WorkflowSchema"
import type { ExecutorOutput, ExecutorProgressEvent, NodeResult } from "./executor"
import type { ReportFrame, ReportInput, ReportOrigin, SingleReportInput, WorkflowNotRun } from "./reporters"
import { freeName, holdsData, type SecretMasker } from "./secret_masker"
import { errorKind } from "./stored_error"

/*
 * Masking what the program built itself: a run's results, a stored run, a
 * workflow, what a report is made from. Its field names and fixed words are the
 * program's and stay, or it could not be read again. Which they are comes from
 * its shape. What a shape does not name, and all that it calls unknown, is a
 * person's or a tested system's, and is masked names and all.
 */

/** The fields that hold the id of a node, a run or a workflow. An edge's two ends are two more. */
const ID_FIELDS = new Set(["nodeId", "runId", "workflowId", "parentRunId", "parentId", "sourceNodeId", "producerNodeId", "targetWorkflowId", "resumeFromRunId", "resumeFromNodeIds", "failedNodes"])
/** Ids of files, which only the program makes and writes. */
const FILE_IDS = new Set(["screenshotArtifactId", "footageArtifactId"])
/** Records whose names are node ids. The names of every other record are somebody's. */
const KEYED_BY_ID = new Set(["nodeStatuses", "firstFailures"])

interface Masking {
  // The run's own masker, and not any function: what is not of our shapes may hold a secret that is a number.
  readonly mask: SecretMasker
  /** The ids of this workflow and run, which alone stay where an id belongs. */
  readonly ids: ReadonlySet<string>
}

/** `value` of the given shape, masked. */
export function maskOwn<T>({ mask, ids }: Masking, value: T, shape: z.ZodType): T {
  return walk(value, shape, "", "", { mask, ids }) as T
}

function isFixedWord(shape: unknown, value: unknown): boolean {
  if (shape instanceof z.ZodLiteral) return shape.values.has(value as string)
  return shape instanceof z.ZodEnum && shape.options.includes(value as string)
}

/** Whether a text is the program's where it stands: a fixed word, a time, or an id that it knows. */
function isOurs(value: string, shape: z.ZodType, key: string, under: string, ids: ReadonlySet<string>): boolean {
  if (FILE_IDS.has(key) || isFixedWord(shape, value)) return true
  // A secret such as the year is part of every time, and a time that is no longer one cannot be read back.
  if (shape === TimestampSchema) return TimestampSchema.safeParse(value).success
  return ids.has(value) && (ID_FIELDS.has(key) || (under === "edges" && (key === "source" || key === "target")))
}

/** Which of a union's shapes `value` has. */
function optionOf(union: z.ZodUnion, value: unknown): z.ZodType | undefined {
  const options = union.options as readonly z.ZodType[]
  if (!(union instanceof z.ZodDiscriminatedUnion)) return options.find((option) => option.safeParse(value).success)
  // By the word that says it, so that a shape of this file need not check all the rest.
  const by = union.def.discriminator
  return options.find((option) => option instanceof z.ZodObject && isFixedWord(option.shape[by], (value as Record<string, unknown>)[by]))
}

// fallow-ignore-next-line complexity -- one branch for each kind of shape; run_mask.test.ts and secret_words.test.ts cover them.
function walk(value: unknown, shape: z.ZodType, key: string, under: string, masking: Masking): unknown {
  if (value === null || value === undefined) return value
  if (shape instanceof z.ZodOptional || shape instanceof z.ZodNullable || shape instanceof z.ZodDefault) {
    return walk(value, shape.unwrap() as z.ZodType, key, under, masking)
  }
  if (typeof value === "string" && isOurs(value, shape, key, under, masking.ids)) return value
  if (shape instanceof z.ZodUnion) {
    const option = optionOf(shape, value)
    if (option !== undefined) return walk(value, option, key, under, masking)
  } else if (Array.isArray(value)) {
    if (shape instanceof z.ZodArray) return value.map((entry) => walk(entry, shape.element as z.ZodType, key, under, masking))
  } else if (typeof value === "object") {
    if (shape === Result) return keepKind(value as RunResult, walkFields(value, Result, key, masking) as RunResult)
    if (shape instanceof z.ZodObject) return walkFields(value, shape, key, masking)
    if (shape instanceof z.ZodRecord && KEYED_BY_ID.has(key)) return walkById(value, shape.valueType as z.ZodType, key, masking)
  }
  return masking.mask(value, holdsData(key, under))
}

/** The kind of a failure is read back from the words of its error, which may be a secret's too. */
function keepKind(own: RunResult, masked: RunResult): RunResult {
  if (typeof own.error !== "string") return masked
  const kind = errorKind(own.error)
  return errorKind(masked.error!) === kind ? masked : { ...masked, errorKind: kind }
}

/** The fields that the shape names keep their names; any other is masked, name and value. */
function walkFields(value: object, shape: z.ZodObject, key: string, masking: Masking): unknown {
  const fields = shape.shape as Readonly<Record<string, z.ZodType>>
  const others = new Map<string, number>()
  return Object.fromEntries(Object.entries(value).map(([name, entry]) =>
    Object.hasOwn(fields, name)
      ? [name, walk(entry, fields[name]!, name, key, masking)]
      : [freeName(masking.mask(name), others), masking.mask(entry, holdsData(name, key))],
  ))
}

function walkById(value: object, shape: z.ZodType, key: string, masking: Masking): unknown {
  const others = new Map<string, number>()
  return Object.fromEntries(Object.entries(value).map(([name, entry]) =>
    [masking.ids.has(name) ? name : freeName(masking.mask(name), others), walk(entry, shape, name, key, masking)],
  ))
}

// The shapes that have only a type. A field added to the type and not here fails the type check.
type Fields<T> = { readonly [Name in keyof Required<T>]: z.ZodType }

/** The words of a union of strings, all of them. */
const words = <Word extends string>(all: Readonly<Record<Word, true>>): z.ZodType => z.enum(Object.keys(all) as [Word, ...Word[]])

const FormField = z.object({ name: z.string(), value: z.string(), fileName: z.string(), type: z.string(), sizeBytes: z.number() } satisfies Fields<SentFormField>)

const Request = z.object({
  method: HttpMethodSchema,
  url: z.string(),
  headers: z.unknown(),
  // A text body is a string, which is masked like any other; a multipart one is this list.
  body: z.array(FormField),
  binary: z.boolean(),
  bodySizeBytes: z.number(),
  truncated: z.boolean(),
  notSent: z.boolean(),
  redirectedTo: z.object({ method: HttpMethodSchema, url: z.string() } satisfies Fields<NonNullable<SentRequest["redirectedTo"]>>),
} satisfies Fields<SentRequest & { method: string; url: string }>)

// fallow-ignore-next-line code-duplication -- a list of fields, like every shape here; the report origin below has nothing to do with it.
const Response = z.object({
  body: z.unknown(),
  headers: z.unknown(),
  statusCode: z.number(),
  // A gRPC status by name, made from its code.
  status: z.enum(Object.keys(grpcStatus).filter((name) => Number.isNaN(Number(name)))),
  statusMessage: z.string(),
  trailers: z.unknown(),
  fault: z.object({ code: z.string(), reason: z.string() } satisfies Fields<SoapFault>),
  truncated: z.boolean(),
  bodyEncoding: z.literal("base64"),
  responseSizeBytes: z.number(),
  duration: z.number(),
} satisfies Fields<NonNullable<NodeResult["response"]>>)

// Words of ours that the stored schemas hold as any string, and that a report reads back.
const NodeType = z.union(WorkflowNodeSchema.options.map((node) => node.shape.type))
const BrowserAction = z.union(BrowserNodeDataSchema.options.map((step) => step.shape.action))

const Result = RunResultSchema.extend({
  request: Request.nullable().optional(),
  response: Response.nullable().optional(),
  browser: BrowserStepResultSchema.extend({ action: BrowserAction }).optional(),
})

type NodeStatusEvent = Extract<RunEvent, { kind: "node.status" }>
const nodeStatus = {
  status: RunnerNodeStatusSchema,
  error: z.string(),
  message: z.string(),
  statusCode: z.number(),
}

/** A stored run. */
export const StoredRunShape = RunSchema.extend({
  results: z.array(Result),
  nodeStatuses: z.record(z.string(), z.object(nodeStatus satisfies Fields<Omit<NodeStatusEvent, "kind" | "runId" | "nodeId">>)),
})

export const ProgressEventShape = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("node.status"), runId: z.string(), nodeId: z.string(), ...nodeStatus } satisfies Fields<NodeStatusEvent>),
  z.object({ kind: z.literal("node.result"), runId: z.string(), nodeId: z.string(), result: Result } satisfies Fields<Extract<ExecutorProgressEvent, { kind: "node.result" }>>),
])

export const ExecutorOutputShape = z.object({
  caseName: z.string(),
  status: words<ExecutorOutput["status"]>({ passed: true, failed: true, cancelled: true }),
  startedAt: TimestampSchema,
  seed: z.string(),
  nodeStatuses: z.record(z.string(), RunnerNodeStatusSchema),
  extractedVariables: z.unknown(),
  outputs: z.unknown(),
  results: z.array(Result),
  failedNodes: z.array(z.string()),
  failureMessage: z.string(),
} satisfies Fields<ExecutorOutput>)

type Input<Kind> = Extract<ReportInput, { kind: Kind }>
const SingleInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("run"), run: StoredRunShape, workflow: WorkflowSchema.nullable() } satisfies Fields<Extract<SingleReportInput, { kind: "run" }>>),
  z.object({ kind: z.literal("project"), projectName: z.string(), projectRun: ProjectRunSchema, runs: z.array(StoredRunShape), workflows: z.array(WorkflowSchema) } satisfies Fields<Extract<SingleReportInput, { kind: "project" }>>),
])

export const ReportInputShape = z.discriminatedUnion("kind", [
  ...SingleInput.options,
  z.object({ kind: z.literal("iterations"), title: z.string(), iterations: z.array(SingleInput) } satisfies Fields<Input<"iterations">>),
  z.object({ kind: z.literal("projects"), title: z.string(), projects: z.array(SingleInput) } satisfies Fields<Input<"projects">>),
  z.object({ kind: z.literal("load"), title: z.string(), loadRun: LoadRunSchema.extend({ nodeStats: z.array(LoadNodeStatsSchema.extend({ type: NodeType })), firstFailures: z.record(z.string(), Result) }) } satisfies Fields<Input<"load">>),
])

export const ReportFrameShape = z.object({
  origin: z.object({
    repository: z.string(),
    branch: z.string(),
    commit: z.string(),
    pullRequest: z.string(),
    fork: z.boolean(),
    testsCommit: z.string(),
    buildDigest: z.string(),
    shard: z.string(),
    jobUrl: z.string(),
  } satisfies Fields<ReportOrigin>),
  notRun: z.array(z.object({
    workflowId: z.string(),
    name: z.string(),
    projectName: z.string(),
    reason: words<WorkflowNotRun["reason"]>({ disabled: true, "no-project": true, filtered: true, "earlier-failure": true, bail: true, cancelled: true }),
  } satisfies Fields<WorkflowNotRun>)),
  ranWith: z.array(z.string()),
} satisfies Fields<ReportFrame>)
