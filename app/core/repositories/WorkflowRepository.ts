import type { KVStore, SqliteRow } from "../db"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowListItem } from "@shared/types/WorkflowListItem"
import type { WorkflowChangedEvent } from "@shared/types/WorkflowChangedEvent"
import type { WorkflowEdge } from "@shared/types/WorkflowEdge"
import type { WorkflowNode } from "@shared/types/WorkflowNode"
import type { JsonValue } from "@shared/types/JsonValue"
import type { AssertionItem } from "@shared/types/AssertionItem"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import { inSavedOrder } from "@shared/order/saved_order"
import { slugify } from "@shared/text/slugify"
import { isWorkflowBoundaryNode } from "@shared/graph/boundaries"
import { FRAME_NODE_TYPE, NOTE_NODE_TYPE } from "@shared/graph/frames"
import { generateId } from "../id"
import { getLogger } from "../logging/logger"
import {
  canonicalizeWorkflowGraph,
  deleteRow,
  filteredSetSnapshot,
  getMapped,
  insertAndRead,
  keysetRows,
  parkRow,
  parseJson,
  queryMapped,
  toJson,
} from "./helpers"
import { readListOrder } from "./list_order"
import { holdNotificationsUntilCommit, sendOrHoldNotification } from "./transactionNotifications"
import type { WorkflowRevision } from "@shared/types/WorkflowRevision"
import { WorkflowRevisionRepository, type WorkflowWriteSource } from "./WorkflowRevisionRepository"

/** `workflowId` is minted when absent; an import passes the id it keeps or derives from the file, so a file keeps one identity across imports. */
export type WorkflowCreate = Pick<Workflow, "workspaceId" | "name"> &
  Partial<
    Pick<
      Workflow,
      | "workflowId"
      | "description"
      | "nodes"
      | "edges"
      | "variables"
      | "tags"
      | "collectionId"
      | "selectedEnvironmentId"
      | "browser"
      | "nodeTemplates"
      | "canvasLayout"
    >
  >

export type WorkflowUpdate = Partial<
  Pick<
    Workflow,
    "name" | "description" | "nodes" | "edges" | "variables" | "tags" | "collectionId" | "selectedEnvironmentId" | "browser" | "nodeTemplates" | "canvasLayout"
  >
>

/** Narrow metadata used by the bounded agent workflow discovery surface. */
export interface WorkflowSummaryRow {
  readonly workflowId: string
  readonly workspaceId: string
  readonly name: string
  readonly description: string | null
  readonly collectionId: string | null
  readonly selectedEnvironmentId: string | null
  readonly tags: readonly string[]
  readonly nodeCount: number
  readonly edgeCount: number
  readonly rev: number
  readonly updatedAt: string
}

export interface WorkflowSummaryFilters {
  /** Case-insensitive substring match against the workflow name only. */
  readonly query?: string
  /** Narrow to one project (collection); omitted searches every workflow including project-attached ones. */
  readonly collectionId?: string
  /** Every named tag must be present. */
  readonly tags?: readonly string[]
}

export interface WorkflowSummaryCursor {
  readonly updatedAt: string
  readonly workflowId: string
}

export interface WorkflowSummaryPage {
  readonly items: readonly WorkflowSummaryRow[]
  readonly hasMore: boolean
  readonly snapshot: string
}

const COLUMNS =
  "id, workspace_id, name, graph_json, variables_json, settings_json, rev, createdAt, updatedAt"

/** The one-row read `getById` shares with `create`'s read-back. */
const GET_BY_ID_SQL = `SELECT ${COLUMNS} FROM workflows WHERE id = ? AND parked = 0`

/** `update`'s no-op guard compares every column it writes, so its read adds `slug` to {@link COLUMNS}. */
const GET_BY_ID_FOR_UPDATE_SQL = `SELECT ${COLUMNS}, slug FROM workflows WHERE id = ? AND parked = 0`

/** Where the one project-attachment test lives: `collectionId` is a settings_json key, null or absent when unattached. */
const COLLECTION_ID = "json_extract(settings_json, '$.collectionId')"

/**
 * `listItems`: the sidebar's rows, projected inside SQLite so no graph crosses
 * into JS. The first subquery counts steps, leaving out groups and notes; the
 * second gathers each Call Workflow node's string target. Both mirror the
 * renderer's `toWorkflowListItem`.
 */
const LIST_ITEMS_SQL = `SELECT id, workspace_id, name, rev,
  json_extract(settings_json, '$.description') AS description,
  ${COLLECTION_ID} AS collection_id,
  json_extract(settings_json, '$.selectedEnvironmentId') AS selected_environment_id,
  (SELECT count(*) FROM json_each(graph_json, '$.nodes') AS node
     WHERE json_extract(node.value, '$.type') NOT IN ('${FRAME_NODE_TYPE}', '${NOTE_NODE_TYPE}')) AS node_count,
  (SELECT json_group_array(json_extract(node.value, '$.config.targetWorkflowId'))
     FROM json_each(graph_json, '$.nodes') AS node
     WHERE json_extract(node.value, '$.type') = 'workflow'
       AND json_type(node.value, '$.config.targetWorkflowId') = 'text') AS call_target_ids
FROM workflows WHERE workspace_id = ? AND parked = 0`

/** `listCallers`: workflows holding a Call Workflow node whose `targetWorkflowId` is the second parameter. */
const LIST_CALLERS_SQL = `SELECT ${COLUMNS} FROM workflows WHERE workspace_id = ? AND parked = 0 AND EXISTS (
  SELECT 1 FROM json_each(graph_json, '$.nodes')
  WHERE json_extract(value, '$.type') = 'workflow' AND json_extract(value, '$.config.targetWorkflowId') = ?
) ORDER BY createdAt DESC, id DESC`

interface WorkflowRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly name: string
  readonly graph_json: string
  readonly variables_json: string
  readonly settings_json: string
  readonly rev: number
  readonly createdAt: string
  readonly updatedAt: string
}

interface WorkflowListItemRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly name: string
  readonly rev: number
  readonly description: string | null
  readonly collection_id: string | null
  readonly selected_environment_id: string | null
  readonly node_count: number
  readonly call_target_ids: string
}

/** The stored form of every column an `update` writes; its no-op guard compares against this row. */
interface WorkflowWriteRow extends WorkflowRow {
  readonly slug: string
}

/** A workflow's identity and project, without its graph. */
export interface WorkflowIdentity {
  readonly workflowId: string
  readonly name: string
  readonly collectionId: string | null
}

interface WorkflowGraph {
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
}

interface WorkflowSettings {
  readonly description: string | null
  readonly tags: readonly string[]
  readonly collectionId: string | null
  readonly selectedEnvironmentId: string | null
  readonly nodeTemplates: readonly JsonValue[]
  readonly browser?: WorkflowBrowserSettings | undefined
  /** Left out while null, so a row stored before the field existed still serializes to the same text. */
  readonly canvasLayout?: Workflow["canvasLayout"]
}

interface WorkflowSettingsInput {
  readonly description?: string | null | undefined
  readonly tags?: readonly string[] | undefined
  readonly collectionId?: string | null | undefined
  readonly selectedEnvironmentId?: string | null | undefined
  readonly nodeTemplates?: readonly JsonValue[] | undefined
  readonly browser?: WorkflowBrowserSettings | undefined
  readonly canvasLayout?: Workflow["canvasLayout"]
}

/** The stored settings of a row: everything not given, empty. */
function settingsOf(fields: WorkflowSettingsInput): WorkflowSettings {
  const browser = storedBrowser(fields.browser)
  return {
    description: fields.description ?? null,
    tags: fields.tags ?? [],
    collectionId: fields.collectionId ?? null,
    selectedEnvironmentId: fields.selectedEnvironmentId ?? null,
    nodeTemplates: requestTemplates(fields.nodeTemplates),
    ...(browser !== undefined ? { browser } : {}),
    ...(fields.canvasLayout ? { canvasLayout: fields.canvasLayout } : {}),
  }
}

export class WorkflowRepository {
  /** Each workflow's earlier versions; every content write below records one first. */
  public readonly revisions: WorkflowRevisionRepository

  public constructor(
    private readonly store: KVStore,
    private readonly onChanged?: (event: WorkflowChangedEvent) => void,
  ) {
    this.revisions = new WorkflowRevisionRepository(store)
  }

  public create(input: WorkflowCreate): Workflow {
    const id = input.workflowId ?? generateId()
    const graph = canonicalWorkflow({ nodes: input.nodes ?? [], edges: input.edges ?? [] })
    const settings = settingsOf(input)
    const created = insertAndRead(
      this.store,
      "INSERT INTO workflows (id, workspace_id, scopeId, name, slug, graph_json, variables_json, settings_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, input.workspaceId, input.workspaceId, input.name, slugify(input.name, id), toJson(graph), toJson(input.variables ?? {}), toJson(settings)],
      () => this.getById(id),
      `workflow ${id} missing after insert`,
    )
    this.notifyChanged(created)
    return created
  }

  /**
   * Transactions hold write notifications until the outermost commit, so a
   * caller composing several writes (an import, a workspace move) cannot
   * announce snapshots that a later rollback would disown.
   */
  public transaction<T>(fn: () => T): T {
    return holdNotificationsUntilCommit(this.store, () => this.store.transaction(fn))
  }

  public getById(workflowId: string): Workflow | undefined {
    return getMapped<WorkflowRow, Workflow>(this.store, GET_BY_ID_SQL, [workflowId], rowToWorkflow)
  }

  /** Whether a row holds this id, set aside or not: an id that is free to create with has none. */
  public isIdTaken(workflowId: string): boolean {
    return this.store.get("SELECT 1 FROM workflows WHERE id = ?", [workflowId]) !== undefined
  }

  public getByIdInWorkspace(workflowId: string, workspaceId: string): Workflow | undefined {
    return getMapped<WorkflowRow, Workflow>(
      this.store,
      `SELECT ${COLUMNS} FROM workflows WHERE id = ? AND workspace_id = ? AND parked = 0`,
      [workflowId, workspaceId],
      rowToWorkflow,
    )
  }

  /**
   * List a workspace's workflows, newest first. `includeAttached=false` (the
   * default "Workflows" tab) hides workflows already grouped under a project;
   * `true` (the "Projects" view) returns every one.
   */
  public listByWorkspace(workspaceId: string, includeAttached = false): { items: readonly Workflow[]; total: number } {
    const items = queryMapped(
      this.store,
      `SELECT ${COLUMNS} FROM workflows WHERE workspace_id = ? AND parked = 0${includeAttached ? "" : ` AND ${COLLECTION_ID} IS NULL`} ORDER BY createdAt DESC, id DESC`,
      [workspaceId],
      rowToWorkflow,
    )
    return { items, total: items.length }
  }

  public listByCollection(workspaceId: string, collectionId: string): { items: readonly Workflow[]; total: number } {
    const items = queryMapped(
      this.store,
      `SELECT ${COLUMNS} FROM workflows WHERE workspace_id = ? AND parked = 0 AND ${COLLECTION_ID} = ? ORDER BY createdAt DESC, id DESC`,
      [workspaceId, collectionId],
      rowToWorkflow,
    )
    return { items, total: items.length }
  }

  /**
   * The sidebar's rows. `includeAttached=false` hides workflows already in a
   * project and lists the rest in the workspace's saved order, those it does
   * not name first; otherwise, and among those, newest first.
   */
  public listItems(workspaceId: string, includeAttached = false): { items: readonly WorkflowListItem[]; total: number } {
    const newestFirst = queryMapped(
      this.store,
      `${LIST_ITEMS_SQL}${includeAttached ? "" : ` AND ${COLLECTION_ID} IS NULL`} ORDER BY createdAt DESC, id DESC`,
      [workspaceId],
      rowToListItem,
    )
    const items = includeAttached
      ? newestFirst
      : inSavedOrder(newestFirst, readListOrder(this.store, workspaceId).workflowOrder, (workflow) => workflow.workflowId)
    return { items, total: items.length }
  }

  /**
   * Every workflow of a workspace as id, name and project only — no graph, variables or settings parsed. Name order.
   * `workflowIds` keeps only those that exist in the workspace.
   */
  public listIdentities(workspaceId: string, workflowIds?: readonly string[]): readonly WorkflowIdentity[] {
    if (workflowIds?.length === 0) return []
    const scope = workflowIds === undefined ? "" : ` AND id IN (${workflowIds.map(() => "?").join(", ")})`
    return this.store
      .query<{ id: string; name: string; collection_id: string | null } & SqliteRow>(
        `SELECT id, name, json_extract(settings_json, '$.collectionId') AS collection_id FROM workflows WHERE workspace_id = ? AND parked = 0${scope} ORDER BY name COLLATE NOCASE, id`,
        [workspaceId, ...(workflowIds ?? [])],
      )
      .map((row) => ({ workflowId: row.id, name: row.name, collectionId: row.collection_id }))
  }

  /** The workspace's workflows with a Call Workflow node that targets `targetWorkflowId`. */
  public listCallers(workspaceId: string, targetWorkflowId: string): readonly Workflow[] {
    return queryMapped(this.store, LIST_CALLERS_SQL, [workspaceId, targetWorkflowId], rowToWorkflow)
  }

  /** Bounded, graph-free discovery query with deterministic keyset ordering. */
  public listSummaries(
    workspaceId: string,
    filters: WorkflowSummaryFilters,
    after: WorkflowSummaryCursor | undefined,
    limit: number,
  ): WorkflowSummaryPage {
    const { rows, hasMore } = this.keysetPage<WorkflowDiscoveryRow>(
      "id, workspace_id, name, graph_json, settings_json, rev, updatedAt",
      workspaceId,
      filters,
      after,
      limit,
    )
    return { items: rows.map(rowToSummary), hasMore, snapshot: this.summariesSnapshot(workspaceId, filters) }
  }

  /**
   * The same filtered keyset page as {@link listSummaries}, with whole
   * workflows: for reads that summarise each graph (the workspace map) without
   * loading every workflow of the workspace for one page.
   */
  public listGraphPage(
    workspaceId: string,
    filters: WorkflowSummaryFilters,
    after: WorkflowSummaryCursor | undefined,
    limit: number,
  ): { items: readonly Workflow[]; hasMore: boolean; snapshot: string } {
    const { rows, hasMore } = this.keysetPage<WorkflowRow>(COLUMNS, workspaceId, filters, after, limit)
    return { items: rows.map(rowToWorkflow), hasMore, snapshot: this.summariesSnapshot(workspaceId, filters) }
  }

  private keysetPage<Row extends SqliteRow>(
    select: string,
    workspaceId: string,
    filters: WorkflowSummaryFilters,
    after: WorkflowSummaryCursor | undefined,
    limit: number,
  ): { rows: readonly Row[]; hasMore: boolean } {
    return keysetRows<Row>(this.store, {
      select,
      table: "workflows",
      set: summaryFilterClauses(workspaceId, filters),
      sortColumn: "updatedAt",
      ...(after !== undefined ? { after: { sortKey: after.updatedAt, id: after.workflowId } } : {}),
      limit,
    })
  }

  /**
   * Revision fingerprint of a filtered discovery set (row count, revision sum,
   * newest timestamp). Cursors seal this value; a page requested against a
   * changed set is rejected so the caller re-reads from the start instead of
   * silently skipping or repeating rows.
   */
  public summariesSnapshot(workspaceId: string, filters: WorkflowSummaryFilters): string {
    return filteredSetSnapshot(this.store, "workflows", summaryFilterClauses(workspaceId, filters), "rev")
  }

  public countByCollection(workspaceId: string, collectionId: string): number {
    return this.store.get<{ count: number } & SqliteRow>(
      `SELECT COUNT(*) AS count FROM workflows WHERE workspace_id = ? AND parked = 0 AND ${COLLECTION_ID} = ?`,
      [workspaceId, collectionId],
    )?.count ?? 0
  }

  /** The content the workflow had at revision `rev`, when an earlier version of it was kept. */
  public contentAtRev(workflowId: string, rev: number): WorkflowRevision["snapshot"] | undefined {
    return this.revisions.atRev(workflowId, rev)
  }

  /**
   * `source` is who is writing, for the revision this write keeps of what it
   * replaces. A write whose persisted columns would all hold the values they
   * already store is a no-op: it returns the stored workflow unchanged — no
   * revision capture, no UPDATE (whose touch trigger would bump `rev` for
   * nothing), no change notification. The comparison runs on the serialized
   * column values the write would produce, so a re-sent identical graph (an
   * auto-save after a run settles, a layout of an already-laid-out canvas, an
   * agent re-writing what it just read) never moves the revision MCP agents
   * pin their compare-and-swap writes to. Content equality never masks a lost
   * race: {@link updateAtRevision} refuses a stale `expectedRevision` before
   * delegating here, so the no-op short-circuit only ever answers a write the
   * caller was entitled to make.
   */
  public update(workflowId: string, patch: WorkflowUpdate, source: WorkflowWriteSource = "canvas"): Workflow | undefined {
    return this.transaction(() => {
      const row = this.store.get<WorkflowWriteRow>(GET_BY_ID_FOR_UPDATE_SQL, [workflowId])
      if (row === undefined) {
        return undefined
      }
      const existing = rowToWorkflow(row)
      const merged: Workflow = { ...existing, ...patch }
      const graph = canonicalWorkflow({ nodes: merged.nodes, edges: merged.edges })
      const settings = settingsOf(merged)
      const name = merged.name
      const slug = slugify(merged.name, workflowId)
      const graphJson = toJson(graph)
      const variablesJson = toJson(merged.variables)
      const settingsJson = toJson(settings)
      if (
        row.name === name &&
        row.slug === slug &&
        row.graph_json === graphJson &&
        row.variables_json === variablesJson &&
        row.settings_json === settingsJson
      ) {
        return existing
      }
      this.revisions.capture(existing, source)
      this.store.set(
        "UPDATE workflows SET name = ?, slug = ?, graph_json = ?, variables_json = ?, settings_json = ? WHERE id = ?",
        [name, slug, graphJson, variablesJson, settingsJson, workflowId],
      )
      const updated = this.getById(workflowId)
      if (updated !== undefined) this.notifyChanged(updated)
      return updated
    })
  }

  /**
   * Compare-and-swap a whole update against the current revision. Callers that
   * compute a patch from a graph they read earlier (`WorkflowService.patch`)
   * use this so a concurrent edit between the read and the write is reported as
   * a conflict rather than silently overwritten.
   */
  public updateAtRevision(
    workflowId: string,
    expectedRevision: number,
    patch: WorkflowUpdate,
    source: WorkflowWriteSource = "canvas",
  ): Workflow | undefined {
    return this.transaction(() => {
      const existing = this.getById(workflowId)
      if (existing === undefined || existing.rev !== expectedRevision) return undefined
      return this.update(workflowId, patch, source)
    })
  }

  /** Compare-and-swap only one assertion node's rules against the current graph revision. */
  public updateAssertionRules(
    workflowId: string,
    expectedRevision: number,
    assertionNodeId: string,
    mode: "append" | "replace",
    rules: readonly AssertionItem[],
    source: WorkflowWriteSource = "canvas",
  ): Workflow | undefined {
    return this.transaction(() => {
      const existing = this.getById(workflowId)
      if (existing === undefined || existing.rev !== expectedRevision) return undefined

      let found = false
      const nodes = existing.nodes.map((node) => {
        if (node.nodeId !== assertionNodeId || node.type !== "assertion") return node
        found = true
        const current = node.config?.assertions ?? []
        return {
          ...node,
          config: {
            ...(node.config ?? {}),
            assertions: mode === "append" ? [...current, ...rules] : [...rules],
          },
        }
      })
      if (!found) return undefined

      this.revisions.capture(existing, source)
      const graph = canonicalWorkflow({ nodes, edges: existing.edges })
      const result = this.store.set(
        "UPDATE workflows SET graph_json = ? WHERE id = ? AND rev = ?",
        [toJson(graph), workflowId, expectedRevision],
      )
      const updated = result.changes === 1 ? this.getById(workflowId) : undefined
      if (updated !== undefined) this.notifyChanged(updated)
      return updated
    })
  }

  /**
   * Reassign the owning workspace. Deliberately NOT a field of
   * {@link WorkflowUpdate}: `workspace_id` is insert-only for every other
   * caller, and each one of those is a within-workspace edit whose patch must
   * never be able to carry the row out of the workspace the service already
   * authorized. `scopeId` mirrors `workspace_id` on a workspace-scoped row
   * (see `create`), so the two move together or the row's scope goes stale.
   */
  public setWorkspace(workflowId: string, workspaceId: string): Workflow | undefined {
    const existing = this.getById(workflowId)
    if (existing === undefined) return undefined
    this.store.set(
      "UPDATE workflows SET workspace_id = ?, scopeId = ? WHERE id = ?",
      [workspaceId, workspaceId, workflowId],
    )
    const moved = this.getById(workflowId)
    // A move takes the row out of the workspace the open canvas scoped itself
    // to; the renderer needs the event to recognize that and let go of it.
    if (moved !== undefined) this.notifyChanged(moved, existing.workspaceId)
    return moved
  }

  public delete(workflowId: string): boolean {
    return this.remove(workflowId, deleteRow)
  }

  /** Set it aside: the open branch does not have it, and another one may. Observers hear a delete, which is what it is to them. */
  public park(workflowId: string): boolean {
    return this.remove(workflowId, parkRow)
  }

  private remove(workflowId: string, remove: typeof deleteRow | typeof parkRow): boolean {
    const existing = this.getById(workflowId)
    if (existing === undefined) return false
    const removed = remove(this.store, "workflows", workflowId)
    if (removed) this.notifyDeleted(existing.workspaceId, workflowId)
    return removed
  }

  /**
   * Notifications are best-effort and must never turn a committed write into a
   * failure. Inside a transaction they wait for the commit — announcing a write
   * that can still roll back would hand the renderer a phantom snapshot.
   */
  private notifyChanged(workflow: Workflow, movedFrom?: string): void {
    sendOrHoldNotification(this.store, () => {
      try {
        this.onChanged?.(movedFrom === undefined ? { kind: "upsert", workflow } : { kind: "upsert", workflow, movedFrom })
      } catch (error) {
        getLogger("workflow-notify").error("observer failed for workflow", workflow.workflowId, error)
      }
    })
  }

  private notifyDeleted(workspaceId: string, workflowId: string): void {
    sendOrHoldNotification(this.store, () => {
      try {
        this.onChanged?.({ kind: "delete", workspaceId, workflowId })
      } catch (error) {
        getLogger("workflow-notify").error("observer failed for workflow", workflowId, error)
      }
    })
  }
}

interface WorkflowDiscoveryRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly name: string
  readonly graph_json: string
  readonly settings_json: string
  readonly rev: number
  readonly updatedAt: string
}

function summaryFilterClauses(
  workspaceId: string,
  filters: WorkflowSummaryFilters,
): { clauses: string[]; params: (string | number)[] } {
  const clauses = ["workspace_id = ?", "parked = 0"]
  const params: (string | number)[] = [workspaceId]
  if (filters.query !== undefined) {
    clauses.push("lower(name) LIKE ? ESCAPE '\\'")
    params.push(`%${escapeLike(filters.query.toLowerCase())}%`)
  }
  if (filters.collectionId !== undefined) {
    clauses.push("json_extract(settings_json, '$.collectionId') = ?")
    params.push(filters.collectionId)
  }
  for (const tag of filters.tags ?? []) {
    clauses.push("EXISTS (SELECT 1 FROM json_each(settings_json, '$.tags') WHERE value = ?)")
    params.push(tag)
  }
  return { clauses, params }
}

/** Escape the LIKE metacharacters in a caller's search text — no pattern injection. */
function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}

function rowToSummary(row: WorkflowDiscoveryRow): WorkflowSummaryRow {
  const graph = parseJson<{ nodes: readonly unknown[]; edges: readonly unknown[] }>(row.graph_json)
  const settings = parseJson<WorkflowSettings>(row.settings_json)
  return {
    workflowId: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: settings.description,
    collectionId: settings.collectionId,
    selectedEnvironmentId: settings.selectedEnvironmentId,
    tags: [...settings.tags],
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
    rev: row.rev,
    updatedAt: row.updatedAt,
  }
}

// Trust boundary: the import path (ProjectExportService.importProject) and
// any future MCP/CLI write route arrives here with a graph that the lenient
// `BundleInputSchema` allowed through as `z.array(z.unknown())`. The IPC
// `workflows.create`/`workflows.update` handlers validate `nodes` against the
// strict `WorkflowNodeSchema` before reaching the service, but imports do
// not — so the repository itself enforces canonical `KeyValuePair[]` shape
// on every http-request node's KV fields before persisting. This keeps the
// strict schema honest: zod output validation can only succeed if the data
// was canonical when written, so we canonicalise here rather than relax the
// schema or scatter tolerant reads through the runner.
function canonicalWorkflow(graph: WorkflowGraph): WorkflowGraph {
  return canonicalizeWorkflowGraph(graph as unknown as JsonValue) as unknown as WorkflowGraph
}

/**
 * The palette's template list holds imported requests. A parsed workflow also
 * carries its synthetic Start and End, and every template write — the palette
 * import, `workflows.create`, a project or workspace import, a revision
 * restore — reaches storage through this repository, so the invariant lives
 * here: Start and End are never persisted as templates. A template without a
 * `type` predates the typed shape and is still a request, so it is kept.
 */
function requestTemplates(templates: readonly JsonValue[] | undefined): readonly JsonValue[] {
  return (templates ?? []).filter((template) => !isWorkflowBoundaryNode(template))
}

function rowToListItem(row: WorkflowListItemRow): WorkflowListItem {
  return {
    workflowId: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    collectionId: row.collection_id,
    selectedEnvironmentId: row.selected_environment_id,
    rev: row.rev,
    nodeCount: row.node_count,
    callTargetIds: parseJson<string[]>(row.call_target_ids),
  }
}

/** A stored browser setting: an empty object is absent, so existing rows stay byte-identical. */
function storedBrowser(browser: WorkflowBrowserSettings | undefined): WorkflowBrowserSettings | undefined {
  if (browser === undefined) return undefined
  const locale = browser.locale
  const timezoneId = browser.timezoneId
  if (locale === undefined && timezoneId === undefined) return undefined
  return {
    ...(locale !== undefined ? { locale } : {}),
    ...(timezoneId !== undefined ? { timezoneId } : {}),
  }
}

function rowToWorkflow(row: WorkflowRow): Workflow {
  const graph = parseJson<WorkflowGraph>(row.graph_json)
  const settings = parseJson<WorkflowSettings>(row.settings_json)
  const browser = storedBrowser(settings.browser)
  return {
    workflowId: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: settings.description,
    nodes: [...graph.nodes],
    edges: [...graph.edges],
    variables: parseJson<Record<string, JsonValue>>(row.variables_json),
    tags: [...settings.tags],
    collectionId: settings.collectionId,
    selectedEnvironmentId: settings.selectedEnvironmentId,
    ...(browser !== undefined ? { browser } : {}),
    nodeTemplates: [...settings.nodeTemplates],
    canvasLayout: settings.canvasLayout ?? null,
    rev: row.rev,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
