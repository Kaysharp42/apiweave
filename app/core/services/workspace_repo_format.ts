import type { z } from "zod"
import type { Collection } from "@shared/types/Collection"
import type { Environment } from "@shared/types/Environment"
import type { JsonValue } from "@shared/types/JsonValue"
import type { NodePreset } from "@shared/types/NodePreset"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import type { Workspace } from "@shared/types/Workspace"
import type { WorkspaceListOrder } from "@shared/types/WorkspaceListOrder"
import type { WorkspacePendingChangeKind } from "@shared/types/WorkspacePendingChangeKind"
import { baseEnvironmentProblem } from "@shared/environments/environment_chain"
import {
  ATTRIBUTES_FILE,
  ATTRIBUTES_TEXT,
  EnvironmentFileSchema,
  EnvironmentFileV1Schema,
  FORMAT_FILE,
  FormatFileSchema,
  PresetFileSchema,
  ProjectFileSchema,
  RECORD_FOLDER,
  RecordIdSchema,
  WORKSPACE_FILE,
  WORKSPACE_FORMAT,
  WORKSPACE_FORMAT_VERSION,
  WorkflowFileSchema,
  WorkflowFileV2Schema,
  WorkspaceFileSchema,
  compare,
  environmentDocument,
  fileText,
  isTreePath,
  issueText,
  presetDocument,
  projectDocument,
  recordPath,
  toPlain,
  workflowDocument,
  workspaceDocument,
  type EnvironmentContent,
  type PresetContent,
  type ProjectContent,
} from "@shared/workspace-repo/format"
import { assertNoSecretValues } from "@shared/workspace-repo/secret_storage"
import { ValidationError } from "../ipc/errors"
import type { ExportedWorkflow } from "./project_export_service"
import { sanitizeExportValue, sanitizeVariablesForExport } from "./secret_utils"

/**
 * A workspace's repository, written from its rows and read back: the tree
 * itself — its layout, its schemas and how a record becomes a file — is
 * `shared/workspace-repo/format.ts`.
 *
 * Never written: user-scoped environments, secret values or ciphertext, the
 * names of the secrets stored on this machine, runs, agents, and workflow
 * revisions. The stored secret names are local state rather than shared state:
 * a machine that has no value for a name cannot carry "this name exists" (the
 * store holds sealed values only), so writing the local list would have every
 * machine erase the other's names in an endless exchange of commits. The names
 * that matter are in the content anyway, as `{{secrets.NAME}}` wherever they
 * are used. Literal credentials are withheld exactly as an export withholds
 * them (`<SECRET>`); `{{secrets.NAME}}` references stay as written.
 *
 * An environment's `baseEnvironmentId` is written only when its base is one of
 * the workspace-scoped environments in the same snapshot: a user-scoped base is
 * never in the tree, so pointing at it would make the file unreadable. Node
 * presets travel with their stable id, name, node type and sanitized config;
 * their revision and timestamps are local bookkeeping.
 *
 * Everything here is pure: the caller reads the rows and the files.
 *
 * `parseWorkspace` treats its input as untrusted, and enforces exactly this:
 * tree paths (relative, '/'-separated, inside the repository, never in `.git`), the per-file and
 * per-tree size limits, the schema of every file it reads, record ids that can
 * name a file and a file name matching the id it holds, and
 * `assertNoSecretValues` for forbidden secret-*storage* fields (`ciphertext`,
 * `kek`, ...) anywhere. It does NOT reject a literal credential in a file: a
 * user may type one deliberately, so a literal is accepted here and withheld
 * as `<SECRET>` the next time the tree is written — the file heals on sync.
 */

/** One repository file's limit. Shared with the tree walk, which enforces it before reading a file. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024
/** The whole tree's limit. Shared with the tree walk, which enforces it while it reads. */
export const MAX_TREE_BYTES = 100 * 1024 * 1024
/** How many files a tree may hold. Enforced by the tree walk file by file, as it reads them. */
export const MAX_TREE_FILES = 10_000

/** A workspace as its repository holds it: one entry per file, credentials withheld, each list in id order. */
export interface WorkspaceSnapshot {
  readonly workspace: z.infer<typeof WorkspaceFileSchema>
  readonly projects: readonly z.infer<typeof ProjectFileSchema>[]
  readonly workflows: readonly z.infer<typeof WorkflowFileSchema>[]
  readonly environments: readonly z.infer<typeof EnvironmentFileSchema>[]
  readonly presets: readonly z.infer<typeof PresetFileSchema>[]
}

/** One workspace's rows, as its repositories return them: what a snapshot is built from. */
export interface WorkspaceRecords {
  readonly workspace: Workspace & Partial<WorkspaceListOrder>
  readonly projects: readonly Collection[]
  readonly workflows: readonly Workflow[]
  /** Every environment of the workspace; user-scoped ones are left out of the snapshot here. */
  readonly environments: readonly Environment[]
  readonly presets: readonly NodePreset[]
}

/** The parts of a workflow every export writes, whether it comes from a row or from a file. */
interface WorkflowContent {
  readonly workflowId: string
  readonly name: string
  readonly description?: string | null | undefined
  readonly nodes: readonly unknown[]
  readonly edges: readonly unknown[]
  readonly variables: Readonly<Record<string, unknown>>
  readonly tags: readonly string[]
  readonly selectedEnvironmentId?: string | null | undefined
  readonly browser?: WorkflowBrowserSettings | undefined
  readonly nodeTemplates?: readonly unknown[] | undefined
  readonly canvasLayout?: Workflow["canvasLayout"]
}

interface TreeFile {
  readonly path: string
  readonly label: string
  readonly schema: z.ZodType
  readonly document: Record<string, JsonValue>
}

/** The snapshot of a workspace's rows: what the repository would hold, withheld credentials included. */
export function workspaceSnapshot(records: WorkspaceRecords): WorkspaceSnapshot {
  const environments = records.environments.filter((environment) => environment.scopeType === "workspace")
  const environmentIds = new Set(environments.map((environment) => environment.environmentId))
  return {
    workspace: checked(`workspace '${records.workspace.name}'`, WorkspaceFileSchema, workspaceDocument(records.workspace)),
    projects: byId(records.projects.map(snapshotProject), (project) => project.projectId),
    workflows: byId(records.workflows.map(snapshotWorkflow), (workflow) => workflow.workflowId),
    environments: byId(environments.map((environment) => snapshotEnvironment(environment, environmentIds)), (environment) => environment.environmentId),
    presets: byId(records.presets.map(snapshotPreset), (preset) => preset.presetId),
  }
}

/**
 * The repository's files for a snapshot: relative path (always `/`-separated)
 * to content, in path order. Each file is checked against the schema
 * `parseWorkspace` reads it with, and the whole tree for secret-storage fields,
 * before anything is returned.
 */
export function serializeWorkspace(snapshot: WorkspaceSnapshot): Map<string, string> {
  assertBaseEnvironmentChain(snapshot.environments)
  const tree: TreeFile[] = [
    { path: FORMAT_FILE, label: FORMAT_FILE, schema: FormatFileSchema, document: { format: WORKSPACE_FORMAT, version: WORKSPACE_FORMAT_VERSION } },
    { path: WORKSPACE_FILE, label: WORKSPACE_FILE, schema: WorkspaceFileSchema, document: workspaceDocument(snapshot.workspace) },
    ...snapshot.projects.map((project) => recordFile("project", project.projectId, project.name, ProjectFileSchema, projectDocument(project))),
    ...snapshot.workflows.map((workflow) => recordFile("workflow", workflow.workflowId, workflow.name, WorkflowFileSchema, repoWorkflowDocument(workflow))),
    ...snapshot.environments.map((environment) =>
      recordFile("environment", environment.environmentId, environment.name, EnvironmentFileSchema, repoEnvironmentDocument(environment))),
    ...snapshot.presets.map((preset) =>
      recordFile("preset", preset.presetId, preset.name, PresetFileSchema, repoPresetDocument(preset))),
  ]
  assertNoSecretValues(Object.fromEntries(tree.map((file) => [file.path, file.document])))
  const files = new Map<string, string>([[ATTRIBUTES_FILE, ATTRIBUTES_TEXT]])
  for (const file of tree) {
    if (files.has(file.path)) throw new Error(`two records would be written to ${file.path}`)
    checked(file.label, file.schema, file.document)
    files.set(file.path, fileText(file.document))
  }
  return new Map([...files].sort(([left], [right]) => compare(left, right)))
}

/**
 * Read a repository's files into a snapshot. Refuses, with a ValidationError
 * naming the file at fault: a path that leaves the tree, an oversized file or
 * tree, a missing or foreign `format.json`, a file that does not match its
 * schema or carries a secret-storage field, a record file not named after the
 * id it holds, and an id held by two files. Files outside the format's own
 * (a README, CI config) are ignored.
 */
export function parseWorkspace(files: ReadonlyMap<string, string>): WorkspaceSnapshot {
  checkTree(files)
  const format = readFile(files, FORMAT_FILE, FormatFileSchema)
  const environments = readRecords(
    files,
    "environments",
    format.version === 1 ? EnvironmentFileV1Schema : EnvironmentFileSchema,
    (environment) => environment.environmentId,
  ).map(withBaseEnvironment)
  const snapshot: WorkspaceSnapshot = {
    workspace: readFile(files, WORKSPACE_FILE, WorkspaceFileSchema),
    projects: readRecords(files, "projects", ProjectFileSchema, (project) => project.projectId),
    workflows: readRecords<z.infer<typeof WorkflowFileV2Schema> | z.infer<typeof WorkflowFileSchema>>(
      files,
      "workflows",
      format.version < 3 ? WorkflowFileV2Schema : WorkflowFileSchema,
      (workflow) => workflow.workflowId,
    ).map(withCanvasLayout),
    environments,
    presets: readRecords(files, "presets", PresetFileSchema, (preset) => preset.presetId),
  }
  assertBaseEnvironmentChain(snapshot.environments)
  return snapshot
}

/** What one repository file holds: which kind of record, its id and its name. */
export interface RecordFileSummary {
  readonly kind: WorkspacePendingChangeKind
  readonly id: string
  readonly name: string
}

/** A record file's summary: its kind, its name and the id it holds. */
function fileSummary(kind: WorkspacePendingChangeKind, name: string, id: string): RecordFileSummary {
  return { kind, id, name }
}

/**
 * The kind and the file reader of each record folder: one entry per folder
 * `describeRecordFile` understands, so a new record kind is one line here.
 */
const RECORD_SUMMARIES: Readonly<Record<string, (path: string, text: string) => RecordFileSummary>> = {
  projects: (path, text) => { const { projectId, name } = decode(path, text, ProjectFileSchema); return fileSummary("project", name, projectId) },
  workflows: (path, text) => { const { workflowId, name } = decodeWorkflowFile(path, text); return fileSummary("workflow", name, workflowId) },
  environments: (path, text) => { const { environmentId, name } = decodeEnvironmentFile(path, text); return fileSummary("environment", name, environmentId) },
  presets: (path, text) => { const { presetId, name } = decode(path, text, PresetFileSchema); return fileSummary("preset", name, presetId) },
}

/**
 * The record a single file holds, or undefined for a path that is not a
 * record's (`.apiweave/format.json`, `.gitattributes`, a README). Throws a
 * ValidationError when the path is a record's but its text is not: the caller
 * reads one file out of a history, where `parseWorkspace` has no whole tree.
 */
export function describeRecordFile(path: string, text: string): RecordFileSummary | undefined {
  if (path === WORKSPACE_FILE) {
    const workspace = decode(path, text, WorkspaceFileSchema)
    return { kind: "workspace", id: workspace.workspaceId, name: workspace.name }
  }
  const [folder, file, ...rest] = path.split("/")
  if (file === undefined || rest.length > 0 || !file.endsWith(".json")) return undefined
  const summary = folder === undefined ? undefined : RECORD_SUMMARIES[folder]
  return summary?.(path, text)
}

/** A workflow as it leaves the app (a bundle, a workspace repository): credentials withheld, ids kept. */
export function exportWorkflow(workflow: WorkflowContent): ExportedWorkflow {
  return {
    workflowId: workflow.workflowId,
    name: workflow.name,
    description: workflow.description ?? "",
    nodes: workflow.nodes.map(exportNode),
    edges: workflow.edges.map((edge) => toPlain(edge)),
    variables: sanitizeVariablesForExport(asRecord(toPlain(workflow.variables))),
    tags: workflow.tags,
    selectedEnvironmentId: workflow.selectedEnvironmentId ?? null,
    ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}),
    nodeTemplates: (workflow.nodeTemplates ?? []).map((template) => sanitizeExportValue(toPlain(template))),
    canvasLayout: workflow.canvasLayout ?? null,
  }
}

export function exportNode(node: unknown): JsonValue {
  const plain = asRecord(toPlain(node))
  if (plain["config"] !== undefined) plain["config"] = sanitizeExportValue(plain["config"])
  return plain
}

/** A workflow's file text, without its project link. Also how an import decides a workflow is unchanged: same text, same workflow. */
export function workflowFileText(workflow: ExportedWorkflow): string {
  return fileText(workflowDocument(workflow))
}

/** `text` as JSON, or a ValidationError naming `label`. */
function parseJsonText(label: string, text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new ValidationError(`${label} is not valid JSON (an unresolved merge conflict?): ${error instanceof Error ? error.message : String(error)}`)
  }
}

function snapshotProject(collection: Collection) {
  return checked(`project '${collection.name}'`, ProjectFileSchema, projectDocument(projectContent(collection)))
}

function snapshotWorkflow(workflow: Workflow) {
  return checked(`workflow '${workflow.name}'`, WorkflowFileSchema, repoWorkflowDocument({ ...workflow, projectId: workflow.collectionId ?? null }))
}

function snapshotEnvironment(environment: Environment, syncedEnvironmentIds: ReadonlySet<string>) {
  const baseEnvironmentId = typeof environment.baseEnvironmentId === "string" && syncedEnvironmentIds.has(environment.baseEnvironmentId)
    ? environment.baseEnvironmentId
    : null
  return checked(`environment '${environment.name}'`, EnvironmentFileSchema, repoEnvironmentDocument({ ...environment, baseEnvironmentId }))
}

function snapshotPreset(preset: NodePreset) {
  return checked(`preset '${preset.name}'`, PresetFileSchema, repoPresetDocument(preset))
}

function projectContent(collection: Collection): ProjectContent {
  return {
    projectId: collection.collectionId,
    name: collection.name,
    description: collection.description ?? null,
    color: collection.color ?? null,
    // The stored `order` numbers become the list's order, so only their sequence is kept.
    workflowOrder: [...collection.workflowOrder].sort((left, right) => left.order - right.order || compare(left.workflowId, right.workflowId)),
  }
}

/** Redacted on the way in as well as out: whatever a snapshot holds, a credential never reaches a file. */
export function repoWorkflowDocument(workflow: WorkflowContent & { readonly projectId: string | null }): Record<string, JsonValue> {
  return workflowDocument(exportWorkflow(workflow), { projectId: workflow.projectId })
}

function repoEnvironmentDocument(environment: EnvironmentContent & { readonly isDefault: boolean }): Record<string, JsonValue> {
  return environmentDocument(
    { ...environment, variables: sanitizeVariablesForExport(asRecord(toPlain(environment.variables))) },
    { isDefault: environment.isDefault },
  )
}

/** A preset's config is sanitized exactly as a node's config is, so a literal credential never reaches a file. */
function repoPresetDocument(preset: PresetContent): Record<string, JsonValue> {
  return presetDocument({ ...preset, config: asRecord(sanitizeExportValue(toPlain(preset.config))) })
}

/** An environment file of either version: a version-1 file holds no base, so it extends none. */
function decodeEnvironmentFile(path: string, text: string): z.infer<typeof EnvironmentFileSchema> {
  return decodeAnyVersion(path, text, EnvironmentFileSchema, EnvironmentFileV1Schema, withBaseEnvironment)
}

/** A workflow file of any version: one before version 3 holds no layout. */
function decodeWorkflowFile(path: string, text: string): z.infer<typeof WorkflowFileSchema> {
  return decodeAnyVersion(path, text, WorkflowFileSchema, WorkflowFileV2Schema, withCanvasLayout)
}

/** One file read without its tree's `format.json`: as the current version, else as the older one. */
function decodeAnyVersion<T, L>(path: string, text: string, schema: z.ZodType<T>, legacySchema: z.ZodType<L>, upgrade: (legacy: L) => T): T {
  const value = parseSecretFree(path, text)
  const current = schema.safeParse(value)
  if (current.success) return current.data
  const legacy = legacySchema.safeParse(value)
  if (legacy.success) return upgrade(legacy.data)
  throw new ValidationError(`${path}: ${issueText(current.error)}`)
}

/** A version-1 environment as the current one reads it: it extends none. */
function withBaseEnvironment(environment: z.infer<typeof EnvironmentFileV1Schema> | z.infer<typeof EnvironmentFileSchema>): z.infer<typeof EnvironmentFileSchema> {
  return "baseEnvironmentId" in environment ? environment : { ...environment, baseEnvironmentId: null }
}

/** A workflow from before version 3 as the current one reads it: never arranged. */
function withCanvasLayout(workflow: z.infer<typeof WorkflowFileV2Schema> | z.infer<typeof WorkflowFileSchema>): z.infer<typeof WorkflowFileSchema> {
  return "canvasLayout" in workflow ? workflow : { ...workflow, canvasLayout: null }
}

/** A repository's base-environment links must name environments in the same tree, and must not form a cycle. */
function assertBaseEnvironmentChain(environments: readonly z.infer<typeof EnvironmentFileSchema>[]): void {
  const problem = baseEnvironmentProblem(environments)
  if (problem !== undefined) throw new ValidationError(`environments/: ${problem}`)
}

function recordFile(kind: keyof typeof RECORD_FOLDER, id: string, name: string, schema: z.ZodType, document: Record<string, JsonValue>): TreeFile {
  if (!RecordIdSchema.safeParse(id).success) throw new ValidationError(`${kind} '${name}': its id is not an APIWeave id, so it cannot name a file`)
  return { path: recordPath(RECORD_FOLDER[kind], id, name), label: `${kind} '${name}'`, schema, document }
}

function checked<T>(label: string, schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new ValidationError(`${label}: ${issueText(result.error)}`)
  return result.data
}

function byId<T>(records: readonly T[], idOf: (record: T) => string): T[] {
  return [...records].sort((left, right) => compare(idOf(left), idOf(right)))
}

/** One file past its limit is refused; a reader calls this with the size on disk, before it reads the file. */
export function checkFileSize(path: string, bytes: number): void {
  if (bytes > MAX_FILE_BYTES) throw new ValidationError(`${path} is ${bytes} bytes; a repository file may be at most ${MAX_FILE_BYTES}`)
}

/** Every path relative, `/`-separated and inside the tree; no file or tree past its size limit. */
function checkTree(files: ReadonlyMap<string, string>): void {
  let total = 0
  for (const [path, text] of files) {
    if (!isTreePath(path)) throw new ValidationError(`refusing ${JSON.stringify(path)}: a repository path must be relative, '/'-separated, stay inside the repository and never name git's own .git folder`)
    const bytes = Buffer.byteLength(text, "utf8")
    checkFileSize(path, bytes)
    total += bytes
    if (total > MAX_TREE_BYTES) throw new ValidationError(`${path} pushes the repository over its ${MAX_TREE_BYTES}-byte limit (${total} bytes in total); at most ${MAX_TREE_BYTES} are read`)
  }
}

function readFile<T>(files: ReadonlyMap<string, string>, path: string, schema: z.ZodType<T>): T {
  const text = files.get(path)
  if (text === undefined) throw new ValidationError(`${path} is missing: this is not an APIWeave workspace repository`)
  return decode(path, text, schema)
}

function decode<T>(path: string, text: string, schema: z.ZodType<T>): T {
  return checked(path, schema, parseSecretFree(path, text))
}

/** A file's JSON, refused when it holds a secret value. */
function parseSecretFree(path: string, text: string): unknown {
  const value = parseJsonText(path, text)
  try {
    assertNoSecretValues(value as JsonValue)
  } catch (error) {
    throw new ValidationError(`${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return value
}

/** Every file of one record folder: directly inside it, named `<slug>--<id>.json` after the id it holds, each id once. */
function readRecords<T>(files: ReadonlyMap<string, string>, directory: string, schema: z.ZodType<T>, idOf: (record: T) => string): T[] {
  const records = new Map<string, T>()
  for (const [path, text] of files) {
    if (!path.startsWith(`${directory}/`)) continue
    if (!/^[^/]+\.json$/.test(path.slice(directory.length + 1))) {
      throw new ValidationError(`${path}: only <name>--<id>.json files belong in ${directory}/, and not in subfolders`)
    }
    const record = decode(path, text, schema)
    const id = idOf(record)
    if (!new RegExp(`^${directory}/[a-z0-9-]+--${id}\\.json$`).test(path)) {
      throw new ValidationError(`${path}: a file in ${directory}/ must be named <name>--${id}.json, after the id it holds`)
    }
    if (records.has(id)) throw new ValidationError(`${path}: id ${id} is held by two files`)
    records.set(id, record)
  }
  return byId([...records.values()], idOf)
}

function asRecord(value: JsonValue): Record<string, JsonValue> {
  return isRecord(value) ? value : {}
}

function isRecord(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
