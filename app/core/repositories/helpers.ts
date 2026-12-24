/**
 * Small mapping utilities shared by every repository. Repositories translate
 * the rich camelCase domain aggregates (shared/types) onto the generic SQLite
 * columns (core/db/migrations/001_init.sql) and back — these helpers keep that
 * codec boilerplate in one place.
 */

import type { JsonValue } from "@shared/types/JsonValue"
import { AssertionNodeDataSchema } from "@shared/zod-schemas/AssertionNodeDataSchema"
import { AssertionOperatorSchema } from "@shared/zod-schemas/AssertionOperatorSchema"
import type { AssertionOperator } from "@shared/types/AssertionOperator"
import type { KVStore, SqliteParameters, SqliteRow } from "../db"

/** Parse a JSON column into a known shape. The DB is local and only ever
 * is written by us, so we trust the stored JSON rather than re-validating here
 * (zod validation lives at the IPC boundary, Task 11). */
export function parseJson<T>(text: string): T {
  return JSON.parse(text) as T
}

export function toJson(value: unknown): string {
  return JSON.stringify(value)
}

/** A freshly inserted/updated row is read straight back; its absence is a
 * broken invariant, not a not-found the caller should handle. */
export function mustExist<T>(row: T | undefined, message: string): T {
  if (row === undefined) {
    throw new Error(message)
  }
  return row
}

/**
 * The one-row read every repository's `getX` methods share: fetch, and map
 * only when the row exists — `undefined` passes through untouched.
 */
export function getMapped<Row extends SqliteRow, Mapped>(
  store: KVStore,
  sql: string,
  params: SqliteParameters,
  mapper: (row: Row) => Mapped,
): Mapped | undefined {
  const row = store.get<Row>(sql, params)
  return row === undefined ? undefined : mapper(row)
}

/**
 * The many-row read every repository's `listX` methods share: query, then map
 * each row.
 */
export function queryMapped<Row extends SqliteRow, Mapped>(
  store: KVStore,
  sql: string,
  params: SqliteParameters,
  mapper: (row: Row) => Mapped,
): readonly Mapped[] {
  return store.query<Row>(sql, params).map(mapper)
}

/**
 * Insert one row and read it straight back — a freshly inserted row's absence
 * is a broken invariant, not a not-found the caller should handle.
 *
 * Kept as a helper rather than a two-line `store.set` + `mustExist` at each
 * `create`, because the two-line form makes `RunRepository.create` and
 * `WorkflowRepository.create` clone each other (fallow code-duplication), and
 * the shared shape here is real behaviour: both must read back through their
 * own `getById`, so the mapper stays per-caller via `readBack`.
 */
export function insertAndRead<Mapped>(
  store: KVStore,
  sql: string,
  params: SqliteParameters,
  readBack: () => Mapped | undefined,
  message: string,
): Mapped {
  store.set(sql, params)
  return mustExist(readBack(), message)
}

/** The tables whose rows belong to one workspace through `workspace_id`, and are scoped by a `scopeId` that mirrors it. */
type WorkspaceScopedTable = "collections" | "environments" | "node_presets"

/**
 * The tables whose rows a branch may lack. A row the open branch does not have
 * is parked: kept with everything that hangs off it, and skipped by every read.
 */
export const BRANCH_TABLES = ["workflows", "collections", "environments", "node_presets"] as const

type BranchTable = (typeof BRANCH_TABLES)[number]

function owningWorkspace(store: KVStore, table: WorkspaceScopedTable, id: string): string | undefined {
  return store.get<{ workspace_id: string } & SqliteRow>(`SELECT workspace_id FROM ${table} WHERE id = ? AND parked = 0`, [id])?.workspace_id
}

/** Park one row: the open branch does not have it, and another one may. False when there was no such row. */
export function parkRow(store: KVStore, table: BranchTable, id: string): boolean {
  return store.set(`UPDATE ${table} SET parked = 1 WHERE id = ? AND parked = 0`, [id]).changes > 0
}

/**
 * Delete one row the user asked to delete. In a workspace with a git history
 * it is parked instead, whichever branch is open: another branch may still
 * hold the record, and deleting the row would take its runs and secrets from
 * that branch as well. Which branches hold it is git's to say, so the sync
 * service deletes the row for good once none does, after the commit that
 * records the deletion.
 */
export function deleteRow(store: KVStore, table: BranchTable, id: string): boolean {
  const tracked = store.get(`SELECT 1 FROM ${table} r JOIN workspace_git g ON g.workspace_id = r.workspace_id WHERE r.id = ?`, [id])
  if (tracked !== undefined) return parkRow(store, table, id)
  return store.delete(`DELETE FROM ${table} WHERE id = ? AND parked = 0`, [id]).changes > 0
}

/** Take one workspace-scoped row out with `remove`, then tell `changed` the workspace it left. False, and no call, when there was no row. */
export function removeFromWorkspace(
  store: KVStore,
  table: WorkspaceScopedTable,
  id: string,
  remove: typeof deleteRow | typeof parkRow,
  changed: (workspaceId: string) => void,
): boolean {
  const workspaceId = owningWorkspace(store, table, id)
  if (workspaceId === undefined) return false
  const removed = remove(store, table, id)
  if (removed) changed(workspaceId)
  return removed
}

/**
 * Re-home one workspace-scoped row: `scopeId` mirrors `workspace_id` on such a
 * row, so the two move together or its scope goes stale. Both workspaces are
 * told — one lost the row, the other gained it. False when there was no row.
 */
export function moveToWorkspace(
  store: KVStore,
  table: WorkspaceScopedTable,
  id: string,
  workspaceId: string,
  changed: (workspaceId: string) => void,
): boolean {
  const from = owningWorkspace(store, table, id)
  if (from === undefined) return false
  store.set(`UPDATE ${table} SET workspace_id = ?, scopeId = ? WHERE id = ?`, [workspaceId, workspaceId, id])
  changed(from)
  changed(workspaceId)
  return true
}

// ──────────────────────────────────────────────────────────────────────────
// Canonical node-config normalisation
// ──────────────────────────────────────────────────────────────────────────
//
// `WorkflowNodeSchema` (shared/zod-schemas/WorkflowNodeSchema.ts) is strict:
// `http-request` nodes persist `headers`, `cookies`, `queryParams`,
// `pathVariables` as `KeyValuePair[]` ONLY. Before that contract landed,
// those fields were also written as:
//
//   - a multiline string            (curl/swagger importers, drag-and-drop defaults)
//   - a Record<string, string>      (older JSON-authoring paths)
//   - a raw object with extra keys  (a NodeModal editor edge case)
//
// Both the one-shot DB migration (`003_workflow_node_config_canonical.sql` +
// `canonicalizeExistingWorkflows`) and the per-write trust boundary
// (`WorkflowRepository.create/update`) reduce any of those shapes to the
// canonical `KeyValuePair[]` form via this one helper, so the schema can be
// strict and the runner can read ONE shape only.

export interface KeyValuePair {
  readonly key: string
  readonly value: string
  readonly active?: boolean
}

const KV_FIELDS = ["headers", "cookies", "queryParams", "pathVariables"] as const
type KvField = (typeof KV_FIELDS)[number]

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function isCanonicalPair(v: unknown): v is KeyValuePair {
  if (!isPlainObject(v)) return false
  const { key, value, active } = v as { key: unknown; value: unknown; active?: unknown }
  if (typeof key !== "string" || typeof value !== "string") return false
  if (active !== undefined && typeof active !== "boolean") return false
  return true
}

function isCanonicalKvArray(v: unknown): boolean {
  return Array.isArray(v) && v.every(isCanonicalPair)
}

/** Split a `"key=value"` / `"key:value"` / multiline string into pairs.
 * Keeps insert order; drops blank lines and entries with no separator. */
function stringToPairs(text: string): readonly KeyValuePair[] {
  const pairs: KeyValuePair[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const eq = line.indexOf("=")
    const colon = line.indexOf(":")
    let sep = -1
    if (eq >= 0 && (colon < 0 || eq < colon)) sep = eq
    else if (colon >= 0) sep = colon
    if (sep < 0) {
      pairs.push({ key: line, value: "" })
      continue
    }
    pairs.push({
      key: line.slice(0, sep).trim(),
      value: line.slice(sep + 1).trim(),
    })
  }
  return pairs
}

/** Coerce a non-canonical value (string | record | mixed array) to
 * `KeyValuePair[]`. Unknown / undefined returns an empty array. */
function toKeyValuePairs(value: unknown): readonly KeyValuePair[] {
  if (typeof value === "string") return stringToPairs(value)
  if (isPlainObject(value)) {
    return Object.entries(value).map(([key, val]) => ({
      key,
      value: val === null || val === undefined ? "" : String(val),
      ...(typeof val === "object" ? {} : {}),
    }))
  }
  if (Array.isArray(value)) {
    const pairs: KeyValuePair[] = []
    for (const entry of value) {
      if (isCanonicalPair(entry)) {
        pairs.push(entry)
        continue
      }
      if (isPlainObject(entry)) {
        const { key, value: val, active } = entry as {
          key: unknown
          value: unknown
          active?: unknown
        }
        pairs.push({
          key: key === null || key === undefined ? "" : String(key),
          value: val === null || val === undefined ? "" : String(val),
          ...(typeof active === "boolean" ? { active } : {}),
        })
      }
    }
    return pairs
  }
  return []
}

/**
 * Return a new node with legacy HTTP key/value fields or assertion rules
 * rewritten to their closed canonical shapes, or the SAME reference when
 * nothing needed to change. The startup pass therefore writes back only rows
 * whose `graph_json` actually drifted.
 */
export function canonicalizeNodeConfig(node: unknown): unknown {
  if (!isPlainObject(node)) return node
  const n = node as { type?: unknown; config?: unknown }
  const cfg = n.config
  if (!isPlainObject(cfg)) return node

  if (n.type === "assertion") {
    if (AssertionNodeDataSchema.safeParse(cfg).success) return node

    const rawAssertions = Array.isArray(cfg["assertions"])
      ? cfg["assertions"]
      : typeof cfg["operator"] === "string"
        ? [cfg]
        : []
    let unsupportedOperator = false
    const assertions = rawAssertions.flatMap((raw) => {
      if (!isPlainObject(raw) || typeof raw["operator"] !== "string") return []
      const expectedValue = raw["expectedValue"] ?? raw["expected"]
      const operator = normalizeAssertionOperator(raw["operator"])
      if (operator === null) {
        unsupportedOperator = true
        return []
      }
      return [{
        source: normalizeAssertionSource(raw["source"]),
        path: typeof raw["path"] === "string"
          ? raw["path"]
          : typeof raw["field"] === "string"
            ? raw["field"]
            : "",
        operator,
        ...(expectedValue === undefined ? {} : { expectedValue }),
      }]
    })
    // Preserve unsupported rules byte-for-byte rather than silently weakening
    // a fail-closed workflow into an empty, passing assertion node.
    if (unsupportedOperator) return node
    const nextConfig = {
      assertions,
      ...(typeof cfg["continueOnFail"] === "boolean" ? { continueOnFail: cfg["continueOnFail"] } : {}),
      ...(cfg["failureMode"] === "first" || cfg["failureMode"] === "all"
        ? { failureMode: cfg["failureMode"] }
        : {}),
    }
    return { ...n, config: nextConfig }
  }

  if (n.type !== "http-request") return node

  let changed = false
  const nextConfig: Record<string, unknown> = { ...cfg }
  for (const field of KV_FIELDS) {
    const v = cfg[field]
    if (v === undefined) continue
    if (isCanonicalKvArray(v)) continue
    nextConfig[field] = toKeyValuePairs(v)
    changed = true
  }
  return changed ? { ...n, config: nextConfig } : node
}

/** Read-only array of the KV field names — exported for tests that want to
 * iterate exactly the field set the helper normalises. */
export const CANONICAL_KV_FIELDS: readonly KvField[] = KV_FIELDS

/** Same as {@link canonicalizeNodeConfig}, but typed for the workflow graph
 * shape the repository reads/writes (`{ nodes; edges }`). Returns the same
 * graph reference when no node changed; otherwise a shallow clone with the
 * touched nodes replaced. Pure — no JSON round-trip, so callers writing the
 * result can `JSON.stringify` with their own codec. */
export function canonicalizeWorkflowGraph(graph: unknown): JsonValue {
  if (!isPlainObject(graph)) return graph as JsonValue
  const nodes = (graph as { nodes?: unknown }).nodes
  if (!Array.isArray(nodes)) return graph as JsonValue

  let changed = false
  const nextNodes: JsonValue[] = nodes.map((node) => {
    const normalised = canonicalizeNodeConfig(node) as JsonValue
    if (normalised !== node) changed = true
    return normalised
  })
  return changed
    ? ({ ...(graph as Record<string, unknown>), nodes: nextNodes } as JsonValue)
    : (graph as JsonValue)
}

function normalizeAssertionSource(value: unknown): "prev" | "variables" | "status" | "cookies" | "headers" {
  return value === "variables" || value === "status" || value === "cookies" || value === "headers"
    ? value
    : "prev"
}

function normalizeAssertionOperator(value: string): AssertionOperator | null {
  const aliases: Record<string, AssertionOperator> = {
    not_equals: "notEquals",
    not_contains: "notContains",
    greater_than: "gt",
    greater_than_or_equal: "gte",
    less_than: "lt",
    less_than_or_equal: "lte",
    not_exists: "notExists",
  }
  const canonical = AssertionOperatorSchema.safeParse(value)
  return canonical.success ? canonical.data : (aliases[value] ?? null)
}

/** A filtered row set: the WHERE clauses (ANDed) and their parameters. */
export interface FilteredSet {
  readonly clauses: readonly string[]
  readonly params: readonly (string | number)[]
}

/**
 * Revision fingerprint of a filtered row set: row count, an optional revision
 * sum, and the newest `updatedAt`. Cursors seal it, so a page requested
 * against a changed set is rejected rather than skipping or repeating rows.
 */
export function filteredSetSnapshot(store: KVStore, table: string, set: FilteredSet, revisionColumn?: string): string {
  const revisionSum = revisionColumn === undefined ? "" : `, COALESCE(sum(${revisionColumn}), 0) AS revisionSum`
  const stamp = store.get<{ count: number; revisionSum?: number; newest: string | null } & SqliteRow>(
    `SELECT count(*) AS count${revisionSum}, max(updatedAt) AS newest FROM ${table} WHERE ${set.clauses.join(" AND ")}`,
    [...set.params],
  )
  const parts = [stamp?.count ?? 0, ...(revisionColumn === undefined ? [] : [stamp?.revisionSum ?? 0]), stamp?.newest ?? ""]
  return parts.join(":")
}

/**
 * One page of a filtered row set in deterministic keyset order — newest
 * `sortColumn` first, ties by descending id. Reads one row past the limit to
 * learn whether another page follows.
 */
export function keysetRows<Row extends SqliteRow>(
  store: KVStore,
  query: {
    readonly select: string
    readonly table: string
    readonly set: FilteredSet
    readonly sortColumn: "createdAt" | "updatedAt"
    readonly after?: { readonly sortKey: string; readonly id: string }
    readonly limit: number
  },
): { rows: readonly Row[]; hasMore: boolean } {
  const { sortColumn, after } = query
  const clauses = [...query.set.clauses]
  const params = [...query.set.params]
  if (after !== undefined) {
    clauses.push(`(${sortColumn} < ? OR (${sortColumn} = ? AND id < ?))`)
    params.push(after.sortKey, after.sortKey, after.id)
  }
  const rows = store.query<Row>(
    `SELECT ${query.select} FROM ${query.table} WHERE ${clauses.join(" AND ")} ORDER BY ${sortColumn} DESC, id DESC LIMIT ?`,
    [...params, query.limit + 1],
  )
  return { rows: rows.slice(0, query.limit), hasMore: rows.length > query.limit }
}
