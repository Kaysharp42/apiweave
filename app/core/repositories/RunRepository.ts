import type { KVStore, SqliteRow, SqliteValue } from "../db"
import { BLOB_THRESHOLD_BYTES } from "../db/constants"
import { compressText, decompressText, hashText } from "../db/blobs"
import { RESULT_METADATA, STATUS_METADATA } from "../db/node_metadata"
import type { Run } from "@shared/types/Run"
import type { RunResult } from "@shared/types/RunResult"
import type { ResolvedSecretInfo } from "@shared/types/ResolvedSecretInfo"
import type { RunIteration } from "@shared/types/RunIteration"
import type { RunStartedEvent } from "@shared/types/RunStartedEvent"
import type { JsonValue } from "@shared/types/JsonValue"
import type { RunStartedBy } from "@shared/types/RunStartedBy"
import type { RunnerNodeStatus } from "@shared/types/RunnerNodeStatus"
import { generateId } from "../id"
import { DEFAULT_STORAGE_SETTINGS } from "@shared/constants/storageLimits"
import { RunRetentionRepository, type RunLimits } from "./RunRetentionRepository"
import { filteredSetSnapshot, keysetRows, mustExist, parseJson, toJson } from "./helpers"
import { AssertionEvaluationSchema } from "@shared/zod-schemas/AssertionEvaluationSchema"
import { RunnerNodeStatusSchema } from "@shared/zod-schemas/RunnerNodeStatusSchema"
import { RunResultSchema } from "@shared/zod-schemas/RunResultSchema"
import { RunIterationSchema } from "@shared/zod-schemas/RunIterationSchema"
import { RunStartedBySchema } from "@shared/zod-schemas/RunStartedBySchema"

export type RunCreate = Pick<Run, "workspaceId" | "workflowId"> &
  Partial<
    Pick<
      Run,
      | "status"
      | "trigger"
      | "variables"
      | "selectedEnvironmentId"
      | "nodeStatuses"
      | "iteration"
      | "resumeFromRunId"
      | "resumeFromNodeIds"
      | "resumeMode"
      | "workflowRev"
      | "startedBy"
    >
  >

export type RunUpdate = Partial<
  Pick<
    Run,
    | "status"
    | "trigger"
    | "variables"
    | "nodeStatuses"
    | "results"
    | "selectedEnvironmentId"
    | "startedAt"
    | "completedAt"
    | "duration"
    | "error"
    | "failedNodes"
    | "failureMessage"
    | "resumeFromRunId"
    | "resumeFromNodeIds"
    | "resumeMode"
    | "resolvedSecrets"
  >
>

/** Compact history row: identity, status, timing and failure counts only. */
export interface RunSummaryRow {
  readonly runId: string
  readonly workspaceId: string
  readonly workflowId: string
  readonly status: Run["status"]
  readonly trigger: Run["trigger"]
  readonly startedBy: RunStartedBy | null
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly duration: number | null
  readonly failedNodes: readonly string[]
  readonly failedNodeCount: number
  readonly nodeCount: number
  readonly iteration: RunIteration | null
  /** The run a rerun reused results from; null for an ordinary run. */
  readonly resumeFromRunId: string | null
  /** The workflow revision this run executed; null on a run recorded before it was tracked. */
  readonly workflowRev: number | null
  readonly createdAt: string
  readonly updatedAt: string
}

/**
 * One mark in a workflow's recent history: a run, or every iteration of a
 * data-driven or load run counted as one, the way retention counts them.
 */
export interface RecentRunRow {
  /** The run to open: a group's first failed iteration, else its newest. */
  readonly runId: string
  readonly workflowId: string
  /** A group is running while any iteration is live, and failed when any failed. */
  readonly status: Run["status"]
  readonly trigger: Run["trigger"]
  readonly createdAt: string
  readonly startedAt: string | null
  /** For a group: its first iteration's start to its last one's finish. */
  readonly duration: number | null
  readonly environmentId: string | null
  readonly startedBy: RunStartedBy | null
  readonly failureMessage: string | null
  readonly workflowRev: number | null
  /** 1 for an ordinary run; the number of iterations for a group. */
  readonly iterationCount: number
}

/** How many runs (a data-driven or load run counted once) used an environment. */
export interface EnvironmentRunCount {
  readonly environmentId: string
  readonly count: number
}

/** One passing (all-completed) run group used for pace: a data-driven or load run counts once. */
export interface PassingRunRow {
  readonly workflowId: string
  readonly environmentId: string | null
  /** When the run (or a group's first iteration) started. */
  readonly at: string
  /** Group elapsed time for a data-driven or load run; the run's duration otherwise. */
  readonly durationMs: number
}

/** One node's timing inside a run: only what a per-step bar needs, never request or response data. */
export interface RunNodeTimingRow {
  readonly runId: string
  readonly nodeId: string
  readonly status: RunnerNodeStatus
  readonly durationMs: number
  /** 0-based order in the run's completion order. */
  readonly order: number
}

/** What node evidence needs of a run: its header and only the requested node results. */
export interface RunNodeResultSelection {
  readonly runId: string
  readonly workflowId: string
  readonly status: Run["status"]
  /** Normalized results of the requested nodes that exist, in completion (rowid) order. */
  readonly results: readonly RunResult[]
}

/** One node's metadata-only result for the MCP run snapshot: no bodies, headers or error text. */
export interface RunSnapshotResultRow {
  readonly nodeId: string
  readonly status: RunnerNodeStatus
  readonly duration: number
  readonly statusCode?: number
  readonly expectedStatus?: number | number[]
}

/**
 * A run header with metadata-only node statuses and results, read in one
 * snapshot for the MCP run resource. Never carries response bodies, variables,
 * URLs or error text.
 */
export interface RunSnapshotSource {
  readonly runId: string
  readonly workspaceId: string
  readonly workflowId: string
  readonly status: Run["status"]
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly duration: number | null
  readonly hasError: boolean
  /** Keyed by node id on purpose: the router's redaction pass treats ids as it does for `runs.get`. */
  readonly nodeStatuses: Readonly<Record<string, string | { readonly status?: string; readonly statusCode?: number }>>
  readonly results: readonly RunSnapshotResultRow[]
}

/** One node's duration from a passing run in a pace window, for the usual per-step baseline. */
export interface PassingNodeDurationRow {
  readonly nodeId: string
  readonly durationMs: number
}

/** One node result from a recent run, with the run's workflow, environment and start time for operation grouping. */
export interface OperationNodeTimingRow {
  readonly runId: string
  readonly workflowId: string
  readonly nodeId: string
  readonly status: RunnerNodeStatus
  readonly durationMs: number
  readonly environmentId: string | null
  /** When the run (or a group's representative iteration) started; falls back to its creation time. */
  readonly at: string
}

export interface RunHistoryFilters {
  readonly workflowId?: string
  readonly status?: Run["status"]
}

export interface RunHistoryCursor {
  readonly createdAt: string
  readonly runId: string
}

export interface RunSummaryPage {
  readonly items: readonly RunSummaryRow[]
  readonly hasMore: boolean
  readonly snapshot: string
}

const TERMINAL_STATUSES: ReadonlySet<Run["status"]> = new Set(["completed", "failed", "cancelled", "interrupted"])
const TERMINAL_SQL = "status IN ('completed', 'failed', 'cancelled', 'interrupted')"

/** The fields of a result that `run_blobs` holds when large, as `[parent, key]` in the result. */
const BLOB_FIELDS = [
  ["request", "body"],
  ["response", "body"],
  ["browser", "ariaSnapshot"],
] as const

// Node results and node statuses live one row per node in `run_node_results`
// and `run_node_statuses`; a full-run read stitches them back into the array
// and object the run type carries.
const COLUMNS =
  "id, workspace_id, workflow_id, status, " +
  "(SELECT '{' || coalesce(group_concat(json_quote(node_id) || ':' || entry_json, ',' ORDER BY rowid), '') || '}' " +
  "FROM run_node_statuses WHERE run_id = runs.id) AS node_statuses_json, " +
  "extracted_variables_json, response_metadata_json, startedAt, completedAt, workflow_rev, rev, createdAt, updatedAt, " +
  "(SELECT '[' || coalesce(group_concat(result_json, ',' ORDER BY rowid), '') || ']' FROM run_node_results WHERE run_id = runs.id) AS results_json"

interface RunRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly workflow_id: string
  readonly status: string
  readonly node_statuses_json: string
  readonly extracted_variables_json: string
  readonly response_metadata_json: string
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly workflow_rev: number | null
  readonly rev: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly results_json: string
}

/** The columns a status transition needs: no node results, variables or node statuses. */
interface RunStatusHeaderRow extends SqliteRow {
  readonly workflow_id: string
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly response_metadata_json: string
}

/** Everything on a Run that has no dedicated column or table rides in this blob. */
interface RunMetadata {
  readonly selectedEnvironmentId: string | null
  readonly trigger: Run["trigger"]
  readonly startedBy: RunStartedBy | null
  readonly duration: number | null
  readonly error: string | null
  readonly failedNodes: readonly string[] | null
  readonly failureMessage: string | null
  readonly resumeFromRunId: string | null
  readonly resumeFromNodeIds: readonly string[] | null
  readonly resumeMode: "single" | "all-failed" | null
  readonly resolvedSecrets: readonly ResolvedSecretInfo[]
  readonly iteration: RunIteration | null
}

export class RunRepository {
  public constructor(
    private readonly store: KVStore,
    private readonly limits: () => RunLimits = () => DEFAULT_STORAGE_SETTINGS,
  ) {}

  public create(input: RunCreate): Run {
    const id = generateId()
    const metadata: RunMetadata = {
      selectedEnvironmentId: input.selectedEnvironmentId ?? null,
      trigger: input.trigger ?? "manual",
      startedBy: input.startedBy ?? null,
      duration: null,
      error: null,
      failedNodes: null,
      failureMessage: null,
      resumeFromRunId: input.resumeFromRunId ?? null,
      resumeFromNodeIds: input.resumeFromNodeIds ?? null,
      resumeMode: input.resumeMode ?? null,
      resolvedSecrets: [],
      iteration: input.iteration ?? null,
    }
    const nodeStatuses = input.nodeStatuses ?? {}
    this.store.transaction((tx) => {
      tx.set(
        "INSERT INTO runs (id, workspace_id, workflow_id, scopeId, status, extracted_variables_json, response_metadata_json, workflow_rev, branch) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT branch FROM workspace_git WHERE workspace_id = ?))",
        [
          id,
          input.workspaceId,
          input.workflowId,
          input.workspaceId,
          input.status ?? "pending",
          toJson(input.variables ?? {}),
          toJson(metadata),
          input.workflowRev ?? null,
          input.workspaceId,
        ],
      )
      replaceNodeStatuses(tx, id, nodeStatuses)
    })
    return mustExist(this.getById(id), `run ${id} missing after insert`)
  }

  public getById(runId: string): Run | undefined {
    return this.readRuns("WHERE id = ?", [runId])[0]
  }

  /** Start and finish broadcasts need no node results, bodies or variables. */
  public getEventIdentity(runId: string): RunStartedEvent | undefined {
    const row = this.store.get<
      Pick<RunSummaryQueryRow, "workspace_id" | "workflow_id" | "iteration_json" | "started_by_json">
    >(
      "SELECT workspace_id, workflow_id, response_metadata_json -> '$.iteration' AS iteration_json, response_metadata_json -> '$.startedBy' AS started_by_json FROM runs WHERE id = ?",
      [runId],
    )
    if (row === undefined) return undefined
    return {
      runId,
      workspaceId: row.workspace_id,
      workflowId: row.workflow_id,
      iteration: normalizeIteration(parseJsonColumn(row.iteration_json)),
      startedBy: normalizeStartedBy(parseJsonColumn(row.started_by_json)),
    }
  }

  /**
   * The header of one run and only the named nodes' results, for targeted
   * evidence. Run id and workspace are bound together, so a foreign or unknown
   * run is `undefined` (existence-hiding). Header and rows are read in ONE
   * transaction (one snapshot), so a live run's status never disagrees with its
   * rows. Every id is bound, never spliced. Rows go through the same
   * normalization as {@link getById}, so a row the full read would drop is
   * absent here too. A node with no stored row (not run yet, cleared, invalid)
   * is simply not in `results`; the caller reports it as missing.
   */
  public getNodeResults(runId: string, workspaceId: string, nodeIds: readonly string[]): RunNodeResultSelection | undefined {
    const ids = [...new Set(nodeIds)]
    return this.store.transaction((tx) => {
      const header = tx.get<NodeSelectionHeaderRow>(
        "SELECT id, workflow_id, status FROM runs WHERE id = ? AND workspace_id = ?",
        [runId, workspaceId],
      )
      if (header === undefined) return undefined
      const rows = ids.length === 0
        ? []
        : tx.query<NodeResultJsonRow>(
            `SELECT result_json FROM run_node_results WHERE run_id = ? AND node_id IN (${ids.map(() => "?").join(", ")}) ORDER BY rowid`,
            [runId, ...ids],
          )
      const results = rows.map((row) => parseJson<unknown>(row.result_json))
      restoreBodies(tx, new Map([[header.id, results]]))
      return {
        runId: header.id,
        workflowId: header.workflow_id,
        status: header.status as Run["status"],
        results: normalizeRunResults(results),
      }
    })
  }

  /**
   * The narrow run snapshot the MCP run resource reads: header fields,
   * metadata-only node statuses and metadata-only results, all in ONE
   * transaction so a live run's header and rows agree. Run id and workspace are
   * bound together, so a foreign or unknown run is `undefined`
   * (existence-hiding). Bodies, response metadata, variables and error text are
   * never selected out of SQLite.
   */
  public getRunSnapshot(runId: string, workspaceId: string): RunSnapshotSource | undefined {
    return this.store.transaction((tx) => {
      const header = tx.get<RunSnapshotHeaderRow>(
        "SELECT id, workspace_id, workflow_id, status, startedAt, completedAt, " +
          "response_metadata_json -> '$.duration' AS duration_json, " +
          "response_metadata_json -> '$.error' AS error_json, " +
          "response_metadata_json -> '$.failureMessage' AS failure_message_json " +
          "FROM runs WHERE id = ? AND workspace_id = ?",
        [runId, workspaceId],
      )
      if (header === undefined) return undefined
      const duration = parseJsonColumn(header.duration_json)
      return {
        runId: header.id,
        workspaceId: header.workspace_id,
        workflowId: header.workflow_id,
        status: header.status as Run["status"],
        startedAt: header.startedAt,
        completedAt: header.completedAt,
        duration: typeof duration === "number" ? duration : null,
        // Redaction never turns a non-empty error string into an empty one, so
        // computing presence here is equivalent to computing it after redaction.
        hasError: hasNonEmptyError(parseJsonColumn(header.error_json), parseJsonColumn(header.failure_message_json)),
        nodeStatuses: readSnapshotNodeStatuses(tx, runId),
        results: readSnapshotResults(tx, runId),
      }
    })
  }

  /** A run's status alone — no results, variables or metadata parsed. */
  public getStatus(runId: string): Run["status"] | undefined {
    return this.store.get<{ status: string } & SqliteRow>("SELECT status FROM runs WHERE id = ?", [runId])?.status as
      | Run["status"]
      | undefined
  }

  // Reads are scoped by workspace as well as workflow: RunService authorizes the
  // caller's workspaceId but the workflowId is caller-supplied, so binding both
  // columns stops a caller from reading another workspace's runs via a foreign
  // workflowId (existence-hiding: a mismatch just returns empty/undefined).
  public listByWorkflow(workflowId: string, workspaceId: string): { items: readonly Run[]; total: number } {
    const items = this.readRuns(`WHERE workflow_id = ? AND workspace_id = ? AND ${SHOWN} ORDER BY createdAt DESC, id DESC`, [workflowId, workspaceId, workspaceId])
    return { items, total: items.length }
  }

  public listByWorkspace(workspaceId: string): { items: readonly Run[]; total: number } {
    const items = this.readRuns(`WHERE workspace_id = ? AND ${SHOWN} ORDER BY createdAt DESC, id DESC`, [workspaceId, workspaceId])
    return { items, total: items.length }
  }

  public getLatestRun(workflowId: string, workspaceId: string): Run | undefined {
    return this.readRuns(`WHERE workflow_id = ? AND workspace_id = ? AND ${SHOWN} ORDER BY createdAt DESC, id DESC LIMIT 1`, [
      workflowId,
      workspaceId,
      workspaceId,
    ])[0]
  }

  public getLatestFailedRun(workflowId: string, workspaceId: string): Run | undefined {
    return this.readRuns(
      `WHERE workflow_id = ? AND workspace_id = ? AND status = 'failed' AND ${SHOWN} ORDER BY createdAt DESC, id DESC LIMIT 1`,
      [workflowId, workspaceId, workspaceId],
    )[0]
  }

  /**
   * Bounded, per-node-result-free history query with deterministic keyset
   * ordering. Skips node statuses and `extracted_variables_json`
   * entirely, lifts the three metadata leaves a history row needs
   * (`trigger`, `duration`, `failedNodes`) out of `response_metadata_json` in
   * SQL, and counts node results without reading them — selecting the blob and
   * parsing every historical per-node payload merely to discard it is the cost
   * this surface removes. Absent keys read as SQL NULL and degrade to the
   * same defaults the full-row path applies.
   */
  public listRunSummaries(
    workspaceId: string,
    filters: RunHistoryFilters,
    after: RunHistoryCursor | undefined,
    limit: number,
  ): RunSummaryPage {
    const { rows, hasMore } = keysetRows<RunSummaryQueryRow>(this.store, {
      select:
        "id, workspace_id, workflow_id, status, startedAt, completedAt, workflow_rev, createdAt, updatedAt, " +
        "json_extract(response_metadata_json, '$.trigger') AS trigger, " +
        "json_extract(response_metadata_json, '$.duration') AS duration, " +
        // `->` (not json_extract) so a legacy scalar comes back as JSON text
        // rather than a bare value that would not parse.
        "response_metadata_json -> '$.failedNodes' AS failed_nodes_json, " +
        "response_metadata_json -> '$.iteration' AS iteration_json, " +
        "response_metadata_json -> '$.startedBy' AS started_by_json, " +
        "json_extract(response_metadata_json, '$.resumeFromRunId') AS resume_from_run_id, " +
        "(SELECT count(*) FROM run_node_results WHERE run_id = runs.id) AS node_count",
      table: "runs",
      set: runHistoryFilterClauses(workspaceId, filters),
      sortColumn: "createdAt",
      ...(after !== undefined ? { after: { sortKey: after.createdAt, id: after.runId } } : {}),
      limit,
    })
    return { items: rows.map(rowToRunSummary), hasMore, snapshot: this.runHistorySnapshot(workspaceId, filters) }
  }

  /**
   * Revision fingerprint of a filtered history set (row count plus newest
   * update). History cursors seal this value; a page requested against a
   * changed set is rejected so the caller re-reads from the start.
   */
  public runHistorySnapshot(workspaceId: string, filters: RunHistoryFilters): string {
    const open = this.store.get<{ branch: string } & SqliteRow>("SELECT branch FROM workspace_git WHERE workspace_id = ?", [workspaceId])
    // Two branches can hold as many runs with the same newest one, so the branch is part of the fingerprint.
    return `${filteredSetSnapshot(this.store, "runs", runHistoryFilterClauses(workspaceId, filters))}:${open?.branch ?? ""}`
  }

  /**
   * The newest run of each named workflow, in ONE query — identity and status
   * only, no per-node results or metadata blob. A workflow never run is absent
   * from the map. Scoped by workspace like every other read here.
   */
  public latestRunsByWorkflow(
    workspaceId: string,
    workflowIds: readonly string[],
  ): ReadonlyMap<string, { readonly runId: string; readonly status: Run["status"] }> {
    if (workflowIds.length === 0) return new Map()
    const rows = this.store.query<LatestRunRow>(latestRunsSql(workflowIds.length), [workspaceId, workspaceId, ...workflowIds])
    return new Map(rows.map((row) => [row.workflow_id, { runId: row.id, status: row.status as Run["status"] }]))
  }

  /**
   * The newest `perWorkflow` runs of every workflow in a workspace, in ONE
   * query, newest first within each workflow. A data-driven or load run's
   * iterations come back as one row (see {@link RecentRunRow}), so a load run
   * of thousands of iterations is one mark, not the whole history. Metadata
   * leaves only: no node results, variables or bodies. `environmentId` keeps
   * only runs against that environment; `workflowIds` scopes the scan to those
   * workflows in SQL (through the per-workflow indexes) instead of
   * materializing every workflow's marks.
   */
  public listRecentRunsByWorkflow(
    workspaceId: string,
    perWorkflow: number,
    environmentId?: string,
    workflowIds?: readonly string[],
  ): readonly RecentRunRow[] {
    if (workflowIds?.length === 0) return []
    const environmentClause = environmentId === undefined ? "" : "AND response_metadata_json ->> '$.selectedEnvironmentId' = ?"
    const workflowClause = workflowScopeClause(workflowIds)
    const rows = this.store.query<RecentRunQueryRow>(
      // One pass: a plain run is a group of one. The representative of a group
      // is its failed iteration if any, then the newest, then the largest id:
      // the largest key "failed(0|1) || createdAt || char(1) || id". char(1)
      // sorts below any timestamp character, so BINARY comparison equals
      // ORDER BY (failed) DESC, createdAt DESC, id DESC whatever createdAt's
      // width; the id is what follows the separator. The metadata is read
      // last, for the kept marks only.
      "WITH g AS (" +
        "SELECT workflow_id, count(*) AS run_count, sum(status = 'failed') AS failed_count, " +
        "sum(status IN ('pending', 'running')) AS live_count, min(startedAt) AS group_started, max(completedAt) AS group_completed, " +
        "max(createdAt) AS group_created, max(id) AS group_newest_id, " +
        "max((status = 'failed') || createdAt || char(1) || id) AS pick_key " +
        `FROM runs WHERE workspace_id = ? AND ${SHOWN} ${environmentClause} ${workflowClause} GROUP BY workflow_id, ${RUN_GROUP_SQL}` +
        "), positioned AS (" +
        "SELECT *, substr(pick_key, instr(pick_key, char(1)) + 1) AS pick_id, " +
        "row_number() OVER (PARTITION BY workflow_id ORDER BY group_created DESC, group_newest_id DESC) AS position FROM g" +
        ") SELECT x.id, p.workflow_id, x.status, x.createdAt, x.startedAt, x.workflow_rev, " +
        "x.response_metadata_json ->> '$.trigger' AS trigger, " +
        "x.response_metadata_json ->> '$.duration' AS duration, x.response_metadata_json ->> '$.selectedEnvironmentId' AS environment_id, " +
        "x.response_metadata_json ->> '$.failureMessage' AS failure_message, x.response_metadata_json ->> '$.error' AS error, " +
        "x.response_metadata_json -> '$.startedBy' AS started_by_json, " +
        "p.run_count, p.failed_count, p.live_count, p.group_started, p.group_completed " +
        "FROM positioned p JOIN runs x ON x.id = p.pick_id WHERE p.position <= ? ORDER BY p.workflow_id, p.position",
      [
        workspaceId,
        workspaceId,
        ...(environmentId === undefined ? [] : [environmentId]),
        ...(workflowIds ?? []),
        perWorkflow,
      ],
    )
    return rows.map(rowToRecentRun)
  }

  /**
   * Passing (every iteration completed) run groups of a workspace for pace:
   * groups that started since `since` (ISO), plus each workflow and environment's newest
   * `recentPerWorkflow` passing groups even when older, in ONE query. A
   * data-driven or load run counts once with its group elapsed time, the way
   * {@link listRecentRunsByWorkflow} and retention count it. `environmentId`
   * keeps only runs against that environment; `workflowIds` scopes the read to
   * those workflows, like {@link listRecentRunsByWorkflow}.
   */
  public listPassingDurations(
    workspaceId: string,
    since: string,
    recentPerWorkflow: number,
    environmentId?: string,
    workflowIds?: readonly string[],
  ): readonly PassingRunRow[] {
    if (workflowIds?.length === 0) return []
    const environmentClause = environmentId === undefined ? "" : `AND ${RUN_ENVIRONMENT_SQL} = ?`
    const workflowClause = workflowScopeClause(workflowIds)
    // Filtered: every kept row is in `environmentId`, so it is bound rather than re-extracted from each row.
    const environmentColumn = environmentId === undefined ? `max(${RUN_ENVIRONMENT_SQL})` : "?"
    const rows = this.store.query<PassingRunQueryRow>(
      // One pass: a run that is no iteration is a group of one. `duration` is
      // read only for the kept single-run groups; a multi-run group is timed
      // from its first start to its last finish.
      "WITH g AS (" +
        "SELECT workflow_id, count(*) AS run_count, sum(status != 'completed') AS incomplete_count, " +
        "min(coalesce(startedAt, createdAt)) AS at, min(startedAt) AS group_started, max(completedAt) AS group_completed, " +
        `max(createdAt) AS newest_created, max(id) AS newest_id, ${environmentColumn} AS environment_id ` +
        `FROM runs WHERE workspace_id = ? AND ${SHOWN} ${environmentClause} ${workflowClause} GROUP BY workflow_id, ${RUN_GROUP_SQL}` +
        "), p AS (" +
        "SELECT *, row_number() OVER (PARTITION BY workflow_id, environment_id ORDER BY newest_created DESC, newest_id DESC) AS recent_position " +
        "FROM g WHERE incomplete_count = 0" +
        ") SELECT p.workflow_id, p.run_count, p.at, p.group_started, p.group_completed, p.environment_id, " +
        "CASE WHEN p.run_count = 1 THEN x.response_metadata_json ->> '$.duration' END AS own_duration " +
        "FROM p JOIN runs x ON x.id = p.newest_id WHERE p.at >= ? OR p.recent_position <= ? ORDER BY p.workflow_id, p.at ASC",
      [
        ...(environmentId === undefined ? [] : [environmentId]), // the `? AS environment_id` in the select list comes first
        workspaceId,
        workspaceId,
        ...(environmentId === undefined ? [] : [environmentId]),
        ...(workflowIds ?? []),
        since,
        recentPerWorkflow,
      ],
    )
    return rows.flatMap((row) => {
      const passing = rowToPassingRun(row)
      return passing === null ? [] : [passing]
    })
  }

  /**
   * Per-node timings for a batch of runs of one workflow in one workspace, in
   * one query. The workspace and workflow are bound in SQL, so a missing or
   * foreign run id simply yields no rows (existence-hiding). Extracts only
   * nodeId, status, duration and completion order from `result_json` in SQL:
   * response bodies, request data and variables never leave SQLite.
   */
  public listNodeTimings(
    workspaceId: string,
    workflowId: string,
    runIds: readonly string[],
  ): readonly RunNodeTimingRow[] {
    const ids = [...new Set(runIds)]
    if (ids.length === 0) return []

    const placeholders = ids.map(() => "?").join(", ")
    const rows = this.store.query<NodeTimingQueryRow>(
      "SELECT n.run_id, " +
        "json_extract(n.result_json, '$.nodeId') AS node_id, " +
        "json_extract(n.result_json, '$.status') AS status, " +
        "json_extract(n.result_json, '$.duration') AS duration_ms, " +
        "row_number() OVER (PARTITION BY n.run_id ORDER BY n.rowid) - 1 AS step_order " +
        `FROM ${RESULT_METADATA} n JOIN runs r ON r.id = n.run_id ` +
        `WHERE r.workspace_id = ? AND r.workflow_id = ? AND ${SHOWN} AND r.id IN (${placeholders}) ` +
        "ORDER BY n.run_id, n.rowid",
      [workspaceId, workflowId, workspaceId, ...ids],
    )
    return rows.flatMap((row) => {
      const timing = rowToNodeTiming(row)
      return timing === null ? [] : [timing]
    })
  }

  /**
   * Per-node timings of every workflow's newest `perWorkflow` run groups in a
   * workspace, oldest first, for grouping calls by API operation. A
   * data-driven or load run's iterations count as one group and its failed
   * iteration is the representative, the way the run overview picks marks.
   * `environmentId` keeps only runs against that environment. Extracts only
   * node id, status, duration and run timing from `result_json` in SQL: no
   * request or response bodies, variables or errors leave SQLite.
   */
  public listOperationNodeTimings(
    workspaceId: string,
    perWorkflow: number,
    environmentId?: string,
  ): readonly OperationNodeTimingRow[] {
    const environmentClause = environmentId === undefined ? "" : "AND response_metadata_json ->> '$.selectedEnvironmentId' = ?"
    const params = environmentId === undefined ? [workspaceId, workspaceId, perWorkflow] : [workspaceId, workspaceId, environmentId, perWorkflow]
    const rows = this.store.query<OperationNodeTimingQueryRow>(
      "WITH r AS MATERIALIZED (" +
        "SELECT id, workflow_id, status, createdAt, coalesce(startedAt, createdAt) AS at, " +
        "response_metadata_json ->> '$.selectedEnvironmentId' AS environment_id, " +
        `${RUN_GROUP_SQL} AS run_group FROM runs WHERE workspace_id = ? AND ${SHOWN} ${environmentClause}` +
        "), g AS (" +
        "SELECT workflow_id, run_group, " +
        "row_number() OVER (PARTITION BY workflow_id ORDER BY max(createdAt) DESC, max(id) DESC) AS position " +
        "FROM r GROUP BY workflow_id, run_group" +
        "), picked AS (" +
        "SELECT r.id, r.workflow_id, r.at, r.environment_id, " +
        "row_number() OVER (PARTITION BY r.workflow_id, r.run_group ORDER BY (r.status = 'failed') DESC, r.createdAt DESC, r.id DESC) AS pick " +
        "FROM r JOIN g ON g.workflow_id = r.workflow_id AND g.run_group = r.run_group WHERE g.position <= ?" +
        ") SELECT p.id AS run_id, p.workflow_id, p.at, p.environment_id, " +
        "json_extract(n.result_json, '$.nodeId') AS node_id, " +
        "json_extract(n.result_json, '$.status') AS status, " +
        "json_extract(n.result_json, '$.duration') AS duration_ms " +
        `FROM picked p JOIN ${RESULT_METADATA} n ON n.run_id = p.id ` +
        "WHERE p.pick = 1 ORDER BY p.at ASC, p.id ASC, n.rowid ASC",
      params,
    )
    return rows.flatMap((row) => {
      const timing = rowToOperationNodeTiming(row)
      return timing === null ? [] : [timing]
    })
  }

  /**
   * Passing-run node durations of one workflow in one environment over a
   * window: one representative (newest) run per passing run group, so a
   * data-driven or load run counts once, the way pace and retention count it.
   * Extracts nodeId/duration in SQL and keeps only passed node results.
   */
  public listPassingNodeDurations(
    workspaceId: string,
    workflowId: string,
    since: string,
    until: string,
    environmentId: string | null,
  ): readonly PassingNodeDurationRow[] {
    const environmentClause =
      environmentId === null
        ? "AND response_metadata_json ->> '$.selectedEnvironmentId' IS NULL"
        : "AND response_metadata_json ->> '$.selectedEnvironmentId' = ?"
    const params =
      environmentId === null
        ? [workspaceId, workflowId, workspaceId, since, until]
        : [workspaceId, workflowId, workspaceId, environmentId, since, until]
    const rows = this.store.query<PassingNodeQueryRow>(
      "WITH r AS MATERIALIZED (" +
        "SELECT id, workflow_id, status, startedAt, completedAt, createdAt, " +
        `${RUN_GROUP_SQL} AS run_group FROM runs WHERE workspace_id = ? AND workflow_id = ? AND ${SHOWN} ${environmentClause}` +
        "), g AS (" +
        "SELECT workflow_id, run_group, sum(status != 'completed') AS incomplete_count, " +
        "min(coalesce(startedAt, createdAt)) AS at FROM r GROUP BY workflow_id, run_group" +
        "), picked AS (" +
        "SELECT r.id, " +
        "row_number() OVER (PARTITION BY r.workflow_id, r.run_group ORDER BY r.createdAt DESC, r.id DESC) AS pick " +
        "FROM r JOIN g ON g.workflow_id = r.workflow_id AND g.run_group = r.run_group " +
        "WHERE g.incomplete_count = 0 AND g.at >= ? AND g.at <= ?" +
        ") SELECT json_extract(n.result_json, '$.nodeId') AS node_id, " +
        "json_extract(n.result_json, '$.duration') AS duration_ms " +
        `FROM picked p JOIN ${RESULT_METADATA} n ON n.run_id = p.id ` +
        "WHERE p.pick = 1 AND json_extract(n.result_json, '$.status') = 'passed' " +
        "ORDER BY p.id, n.rowid",
      params,
    )
    return rows.flatMap((row) => {
      const duration = rowToPassingNodeDuration(row)
      return duration === null ? [] : [duration]
    })
  }

  /**
   * Each environment's run count in a workspace since `since` (ISO), most
   * used first; a data-driven or load run counts once. Runs with no
   * environment are left out.
   */
  public countRunsByEnvironment(workspaceId: string, since: string): readonly EnvironmentRunCount[] {
    const environment = "response_metadata_json ->> '$.selectedEnvironmentId'"
    return this.store
      .query<{ environment_id: string; run_count: number } & SqliteRow>(
        `SELECT ${environment} AS environment_id, count(DISTINCT ${RUN_GROUP_SQL}) AS run_count FROM runs ` +
          `WHERE workspace_id = ? AND ${SHOWN} AND createdAt >= ? AND ${environment} IS NOT NULL ` +
          "GROUP BY environment_id ORDER BY run_count DESC, max(createdAt) DESC",
        [workspaceId, workspaceId, since],
      )
      .map((row) => ({ environmentId: row.environment_id, count: row.run_count }))
  }

  /**
   * All runs still in a non-terminal state (`pending` or `running`), oldest
   * first. The scheduler's `reconcileOnStartup` marks each as `interrupted` —
   * never auto-resumes (decision: re-run is the user's choice).
   */
  public listNonTerminal(): readonly Run[] {
    return this.readRuns("WHERE status IN ('pending', 'running') ORDER BY createdAt ASC, id ASC", [])
  }

  public update(runId: string, patch: RunUpdate): Run | undefined {
    const existing = this.getById(runId)
    if (existing === undefined) {
      return undefined
    }
    this.writeRun({ ...existing, ...patch })
    return this.getById(runId)
  }

  /**
   * Port of `RunRepository.update_status`: stamps `startedAt` on first
   * transition to running and `completedAt`/`duration` on any terminal state.
   *
   * Field-level write (decision #6b): touches only the status/timestamp columns
   * and patches `duration`/`error` into the metadata blob — it never rewrites
   * node statuses or `extracted_variables_json`, so per-node progress written
   * by {@link appendNodeStatus} is never clobbered by a status transition.
   * Returns false, writing nothing, for a run that does not exist; callers that need the run read it themselves.
   * A load run's iterations skip history pruning here; the load coordinator
   * prunes once per group instead.
   */
  public updateStatus(runId: string, status: Run["status"], error?: string): boolean {
    return this.store.transaction((tx) => {
      const header = tx.get<RunStatusHeaderRow>(
        "SELECT workflow_id, startedAt, completedAt, response_metadata_json FROM runs WHERE id = ?",
        [runId],
      )
      if (header === undefined) return false
      const metadata = normalizeRunMetadata(parseJson<unknown>(header.response_metadata_json))
      const now = new Date().toISOString()
      const startedAt = status === "running" && header.startedAt == null ? now : header.startedAt
      const terminal = TERMINAL_STATUSES.has(status)
      const completedAt = terminal ? now : header.completedAt
      const duration =
        terminal && startedAt != null ? Date.parse(completedAt ?? now) - Date.parse(startedAt) : metadata.duration
      tx.set(
        "UPDATE runs SET status = ?, startedAt = ?, completedAt = ?, " +
          "response_metadata_json = json_set(response_metadata_json, '$.duration', ?, '$.error', ?) WHERE id = ?",
        [status, startedAt, completedAt, duration, error ?? metadata.error ?? null, runId],
      )
      // A load run's iterations are pruned by the load coordinator, once per group, not once per iteration.
      if (terminal && metadata.iteration?.load !== true) {
        new RunRetentionRepository(tx).prune(header.workflow_id, this.limits())
      }
      return true
    })
  }

  /**
   * Apply the run and screenshot limits to a workflow now. The load coordinator
   * calls this when a load group starts and when it ends.
   */
  public pruneHistory(workflowId: string): void {
    new RunRetentionRepository(this.store).prune(workflowId, this.limits())
  }

  /** Whether a screenshot a step result names is still stored. */
  public hasArtifact(artifactId: string): boolean {
    return this.store.get<SqliteRow>("SELECT 1 FROM run_artifacts WHERE id = ?", [artifactId]) !== undefined
  }

  /**
   * Record the workflow revision this run executes. Written when the run starts,
   * from the workflow the executor just read — not when it was queued: a run
   * that waits behind the concurrency cap executes whatever the workflow has
   * become by the time it starts.
   */
  public setWorkflowRev(runId: string, rev: number): void {
    this.store.set("UPDATE runs SET workflow_rev = ? WHERE id = ?", [rev, runId])
  }

  /**
   * Upsert one node's status entry into `run_node_statuses` (decision #6b): a
   * single-row write, so a transition never re-parses or rewrites earlier
   * entries. The executor (Task 14) calls this per node completion; a trigger
   * on the table bumps the run's rev/updatedAt. A run that no longer exists
   * stores nothing.
   */
  public appendNodeStatus(runId: string, nodeId: string, entry: JsonValue): void {
    this.store.set(
      "INSERT INTO run_node_statuses (run_id, node_id, entry_json) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM runs WHERE id = ?) " +
        "ON CONFLICT(run_id, node_id) DO UPDATE SET entry_json = excluded.entry_json",
      [runId, nodeId, toJson(entry), runId],
    )
  }

  /**
   * Merge extracted variables into `extracted_variables_json` via `json_patch`
   * (RFC 7386 object merge) — targeted column write, whole row untouched.
   */
  public mergeExtractedVariables(runId: string, variables: Record<string, JsonValue>): void {
    this.store.set("UPDATE runs SET extracted_variables_json = json_patch(extracted_variables_json, json(?)) WHERE id = ?", [
      toJson(variables),
      runId,
    ])
  }

  /**
   * Store one completed node result without waiting for the rest of the run:
   * a single-row upsert, so a run of n nodes costs n writes rather than
   * rewriting every earlier result on each completion. A run that no longer
   * exists stores nothing.
   */
  public upsertNodeResult(runId: string, result: RunResult): void {
    this.store.transaction((tx) => {
      if (tx.get<SqliteRow>("SELECT 1 FROM runs WHERE id = ?", [runId]) !== undefined) writeNodeResult(tx, runId, result)
    })
  }

  /** Persist the executor's final evidence without rewriting per-node progress. */
  public updateExecutionEvidence(
    runId: string,
    evidence: {
      readonly results: readonly RunResult[]
      readonly extractedVariables: Readonly<Record<string, JsonValue>>
      readonly failedNodes: readonly string[]
      readonly failureMessage: string | null
    },
  ): void {
    this.store.transaction((tx) => {
      const updated = tx.set(
        "UPDATE runs SET extracted_variables_json = ?, " +
          "response_metadata_json = json_set(response_metadata_json, '$.failedNodes', json(?), '$.failureMessage', ?) WHERE id = ?",
        [toJson(evidence.extractedVariables), toJson(evidence.failedNodes), evidence.failureMessage, runId],
      )
      if (updated.changes > 0) writeNodeResults(tx, runId, evidence.results)
    })
  }

  /**
   * Patch safe secret-resolution metadata (`$.resolvedSecrets`) into the run's
   * metadata blob — a targeted `json_set`, NOT a whole-row write, so it never
   * clobbers per-node progress. Holds names + scope + a resolved flag only;
   * never secret values/ciphertext. For masked-secret debug confidence (5.3).
   */
  public setResolvedSecrets(runId: string, secrets: readonly ResolvedSecretInfo[]): void {
    this.store.set("UPDATE runs SET response_metadata_json = json_set(response_metadata_json, '$.resolvedSecrets', json(?)) WHERE id = ?", [
      toJson(secrets),
      runId,
    ])
  }

  /**
   * Delete one finished run of a workspace, with its node results, their
   * bodies and evidence artifacts (FK cascade). A run still pending or running
   * is left alone: the scheduler is writing to it.
   */
  public delete(runId: string, workspaceId: string): boolean {
    // Only a run the lists show: a row from a list read before a switch names another branch's run.
    return this.store.delete(`DELETE FROM runs WHERE id = ? AND workspace_id = ? AND ${TERMINAL_SQL} AND ${SHOWN}`, [
      runId,
      workspaceId,
      workspaceId,
    ]).changes > 0
  }

  /**
   * Clear a workflow's finished runs of the open branch; live runs and other
   * branches' runs are kept. Runs with no branch were made before version
   * history was on and are the main branch's: off it they are kept, though the
   * list shows them. Returns the count deleted.
   */
  public deleteByWorkflow(workflowId: string, workspaceId: string): number {
    return this.store.delete(`DELETE FROM runs WHERE workflow_id = ? AND workspace_id = ? AND ${TERMINAL_SQL} AND ${NOT_PARKED} AND ${CLEARED_ON_OPEN_BRANCH}`, [
      workflowId,
      workspaceId,
      workspaceId,
    ]).changes
  }

  /**
   * Drop one run's per-node results, their bodies and evidence artifacts,
   * leaving the run row itself (status, timings, failed nodes) intact. Load mode
   * calls this on each finished iteration so a load run of thousands of
   * iterations retains only aggregate statistics plus the first failure per
   * node, not every response or screenshot.
   */
  public clearNodeResults(runId: string): void {
    this.store.transaction((tx) => {
      tx.delete("DELETE FROM run_node_results WHERE run_id = ?", [runId])
      tx.delete("DELETE FROM run_artifacts WHERE run_id = ?", [runId])
    })
  }

  /** Full runs, the large bodies put back, matched by `clause` (a WHERE and what follows it). */
  private readRuns(clause: string, params: string[]): Run[] {
    const rows = this.store.query<RunRow>(`SELECT ${COLUMNS} FROM runs ${clause}`, params)
    const results = new Map(rows.map((row) => [row.id, parseJson<unknown[]>(row.results_json)]))
    restoreBodies(this.store, results)
    return rows.map((row) => rowToRun(row, results.get(row.id)))
  }

  private writeRun(run: Run): void {
    const metadata: RunMetadata = {
      selectedEnvironmentId: run.selectedEnvironmentId ?? null,
      trigger: run.trigger,
      startedBy: run.startedBy ?? null,
      duration: run.duration ?? null,
      error: run.error ?? null,
      failedNodes: run.failedNodes ?? null,
      failureMessage: run.failureMessage ?? null,
      resumeFromRunId: run.resumeFromRunId ?? null,
      resumeFromNodeIds: run.resumeFromNodeIds ?? null,
      resumeMode: run.resumeMode ?? null,
      resolvedSecrets: run.resolvedSecrets ?? [],
      iteration: run.iteration ?? null,
    }
    this.store.transaction((tx) => {
      tx.set(
        "UPDATE runs SET status = ?, extracted_variables_json = ?, response_metadata_json = ?, startedAt = ?, completedAt = ? WHERE id = ?",
        [
          run.status,
          toJson(run.variables),
          toJson(metadata),
          run.startedAt ?? null,
          run.completedAt ?? null,
          run.runId,
        ],
      )
      writeNodeResults(tx, run.runId, run.results)
      replaceNodeStatuses(tx, run.runId, run.nodeStatuses)
    })
  }
}

function replaceNodeStatuses(store: KVStore, runId: string, statuses: Readonly<Record<string, JsonValue>>): void {
  store.delete("DELETE FROM run_node_statuses WHERE run_id = ?", [runId])
  for (const [nodeId, entry] of Object.entries(statuses)) {
    store.set("INSERT INTO run_node_statuses (run_id, node_id, entry_json) VALUES (?, ?, ?)", [runId, nodeId, toJson(entry)])
  }
}

/**
 * Make the stored results equal `results`, writing only the rows that differ:
 * most are already stored, one by one, as their nodes completed. Reads return
 * rowid order, so when the rows kept are not the start of `results`, in order,
 * each is moved to the end in turn, which keeps its bodies.
 */
function writeNodeResults(store: KVStore, runId: string, results: readonly RunResult[]): void {
  // A node listed twice keeps its first position and its last result.
  const final = new Map(results.map((result) => [result.nodeId, result]))
  const order = [...final.keys()]
  const stored = store
    .query<{ node_id: string } & SqliteRow>("SELECT node_id FROM run_node_results WHERE run_id = ? ORDER BY rowid", [runId])
    .map((row) => row.node_id)
  const kept = stored.filter((nodeId) => final.has(nodeId))
  const inOrder = kept.every((nodeId, index) => nodeId === order[index])
  for (const nodeId of stored.filter((id) => !final.has(id))) {
    store.delete("DELETE FROM run_node_results WHERE run_id = ? AND node_id = ?", [runId, nodeId])
  }
  for (const result of final.values()) writeNodeResult(store, runId, result)
  if (inOrder) return
  for (const nodeId of order) {
    store.set("UPDATE run_node_results SET rowid = (SELECT max(rowid) FROM run_node_results) + 1 WHERE run_id = ? AND node_id = ?", [
      runId,
      nodeId,
    ])
  }
}

/** Upsert one result: its large bodies as links into `run_blobs`, the rest as `result_json`. */
function writeNodeResult(store: KVStore, runId: string, result: RunResult): void {
  const stripped: Record<string, unknown> = { ...result }
  const texts = new Map<string, string>()
  for (const [parent, key] of BLOB_FIELDS) {
    const holder = stripped[parent]
    if (!isRecord(holder)) continue
    const text = JSON.stringify(holder[key])
    if (text === undefined || Buffer.byteLength(text) < BLOB_THRESHOLD_BYTES) continue
    texts.set(`${parent}.${key}`, text)
    stripped[parent] = { ...holder, [key]: null }
  }
  store.set(
    "INSERT INTO run_node_results (run_id, node_id, result_json) VALUES (?, ?, ?) " +
      "ON CONFLICT(run_id, node_id) DO UPDATE SET result_json = excluded.result_json " +
      "WHERE result_json IS NOT excluded.result_json",
    [runId, result.nodeId, toJson(stripped)],
  )
  // The links are compared on their own: a body can change while `result_json` does not.
  const links = new Map(
    store
      .query<{ field: string; hash: string } & SqliteRow>("SELECT field, hash FROM run_node_blobs WHERE run_id = ? AND node_id = ?", [
        runId,
        result.nodeId,
      ])
      .map((row) => [row.field, row.hash]),
  )
  for (const field of links.keys()) {
    if (texts.has(field)) continue
    store.delete("DELETE FROM run_node_blobs WHERE run_id = ? AND node_id = ? AND field = ?", [runId, result.nodeId, field])
  }
  for (const [field, text] of texts) {
    const hash = hashText(text)
    if (links.get(field) === hash) continue
    if (store.get<SqliteRow>("SELECT 1 FROM run_blobs WHERE hash = ?", [hash]) === undefined) {
      store.set("INSERT INTO run_blobs (hash, body) VALUES (?, ?)", [hash, compressText(text)])
    }
    store.set(
      "INSERT INTO run_node_blobs (run_id, node_id, field, hash) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(run_id, node_id, field) DO UPDATE SET hash = excluded.hash",
      [runId, result.nodeId, field, hash],
    )
  }
}

/**
 * Put the bodies held in `run_blobs` back into parsed results, keyed by run id.
 * Assigning to the `null` left behind keeps the key order. A text shared by
 * several results is decompressed once and parsed for each.
 */
function restoreBodies(store: KVStore, resultsByRun: ReadonlyMap<string, readonly unknown[]>): void {
  const links = store.query<{ run_id: string; node_id: string; field: string; hash: string } & SqliteRow>(
    "SELECT run_id, node_id, field, hash FROM run_node_blobs WHERE run_id IN (SELECT value FROM json_each(?))",
    [toJson([...resultsByRun.keys()])],
  )
  if (links.length === 0) return
  const byNode = new Map<string, Record<string, unknown>>()
  for (const [runId, results] of resultsByRun) {
    for (const result of results) {
      if (isRecord(result)) byNode.set(toJson([runId, result["nodeId"]]), result)
    }
  }
  const texts = new Map<string, string>()
  for (const link of links) {
    const [parent, key] = link.field.split(".") as [string, string]
    const holder = byNode.get(toJson([link.run_id, link.node_id]))?.[parent]
    // No holder: a targeted read did not select this node.
    if (!isRecord(holder)) continue
    let text = texts.get(link.hash)
    if (text === undefined) {
      const row = store.get<{ body: Buffer } & SqliteRow>("SELECT body FROM run_blobs WHERE hash = ?", [link.hash])
      text = decompressText(row!.body)
      texts.set(link.hash, text)
    }
    holder[key] = parseJson<unknown>(text)
  }
}

// A data-driven run's iterations share `iteration.groupId` and count as one
// run for retention; any other run is its own group.
const RUN_ITERATION_GROUP_SQL = "response_metadata_json ->> '$.iteration.groupId'"
const RUN_GROUP_SQL = `coalesce(${RUN_ITERATION_GROUP_SQL}, id)`
const RUN_ENVIRONMENT_SQL = "response_metadata_json ->> '$.selectedEnvironmentId'"

/** `AND workflow_id IN (?, …)` for a scoped read; empty when unscoped. Bind the ids after the clause's predecessors. */
function workflowScopeClause(workflowIds: readonly string[] | undefined): string {
  return workflowIds === undefined ? "" : `AND workflow_id IN (${workflowIds.map(() => "?").join(", ")})`
}

/** `stored` is `results_json` parsed, its bodies put back. */
function rowToRun(row: RunRow, stored: unknown): Run {
  const metadata = normalizeRunMetadata(parseJson<unknown>(row.response_metadata_json))
  const results = normalizeRunResults(stored)
  return {
    runId: row.id,
    workspaceId: row.workspace_id,
    workflowId: row.workflow_id,
    selectedEnvironmentId: metadata.selectedEnvironmentId,
    status: row.status as Run["status"],
    trigger: metadata.trigger,
    startedBy: metadata.startedBy,
    variables: parseJson<Record<string, JsonValue>>(row.extracted_variables_json),
    results,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    duration: metadata.duration,
    error: metadata.error,
    failedNodes: metadata.failedNodes === null ? null : [...metadata.failedNodes],
    failureMessage: metadata.failureMessage,
    nodeStatuses: parseJson<Record<string, JsonValue>>(row.node_statuses_json),
    resumeFromRunId: metadata.resumeFromRunId,
    resumeFromNodeIds: metadata.resumeFromNodeIds === null ? null : [...metadata.resumeFromNodeIds],
    resumeMode: metadata.resumeMode,
    resolvedSecrets: [...metadata.resolvedSecrets],
    iteration: metadata.iteration,
    workflowRev: row.workflow_rev,
    rev: row.rev,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function normalizeRunMetadata(value: unknown): RunMetadata {
  const metadata = isRecord(value) ? value : {}
  return {
    selectedEnvironmentId: typeof metadata["selectedEnvironmentId"] === "string" ? metadata["selectedEnvironmentId"] : null,
    trigger: metadata["trigger"] === "schedule" ? "schedule" : "manual",
    startedBy: normalizeStartedBy(metadata["startedBy"]),
    duration: typeof metadata["duration"] === "number" ? metadata["duration"] : null,
    error: typeof metadata["error"] === "string" ? metadata["error"] : null,
    failedNodes: Array.isArray(metadata["failedNodes"])
      ? metadata["failedNodes"].filter((item): item is string => typeof item === "string")
      : null,
    failureMessage: typeof metadata["failureMessage"] === "string" ? metadata["failureMessage"] : null,
    resumeFromRunId: typeof metadata["resumeFromRunId"] === "string" ? metadata["resumeFromRunId"] : null,
    resumeFromNodeIds: Array.isArray(metadata["resumeFromNodeIds"])
      ? metadata["resumeFromNodeIds"].filter((item): item is string => typeof item === "string")
      : null,
    resumeMode: metadata["resumeMode"] === "single" || metadata["resumeMode"] === "all-failed"
      ? metadata["resumeMode"]
      : null,
    resolvedSecrets: Array.isArray(metadata["resolvedSecrets"])
      ? metadata["resolvedSecrets"].flatMap((item) => {
          if (!isRecord(item) || typeof item["name"] !== "string" || typeof item["resolved"] !== "boolean") return []
          const scopeType = item["scopeType"] === "environment" || item["scopeType"] === "workspace"
            ? item["scopeType"]
            : null
          return [{ name: item["name"], resolved: item["resolved"], scopeType }]
        })
      : [],
    iteration: normalizeIteration(metadata["iteration"]),
  }
}

function normalizeIteration(value: unknown): RunIteration | null {
  const parsed = RunIterationSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function normalizeStartedBy(value: unknown): RunStartedBy | null {
  const parsed = RunStartedBySchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** A JSON column read with `->` (JSON text, or NULL when the key is absent), parsed. */
function parseJsonColumn(text: string | null): unknown {
  return text === null ? null : parseJson<unknown>(text)
}

function hasNonEmptyError(error: unknown, failureMessage: unknown): boolean {
  return (typeof error === "string" && error.length > 0) || (typeof failureMessage === "string" && failureMessage.length > 0)
}

function readSnapshotNodeStatuses(tx: KVStore, runId: string): RunSnapshotSource["nodeStatuses"] {
  const rows = tx.query<RunSnapshotStatusRow>(
    "SELECT node_id, json_type(entry_json) AS entry_type, " +
      "CASE WHEN json_type(entry_json) = 'text' THEN entry_json ->> '$' END AS bare, " +
      "entry_json -> '$.status' AS status_json, entry_json -> '$.statusCode' AS status_code_json " +
      `FROM ${STATUS_METADATA} WHERE run_id = ? ORDER BY rowid`,
    [runId],
  )
  const entries: Array<[string, string | { status?: string; statusCode?: number }]> = []
  for (const row of rows) {
    const entry = snapshotStatusEntry(row)
    if (entry !== undefined) entries.push([row.node_id, entry])
  }
  // Object.fromEntries makes a `__proto__` node id an own key, as JSON.parse does.
  return Object.fromEntries(entries)
}

function snapshotStatusEntry(row: RunSnapshotStatusRow): string | { status?: string; statusCode?: number } | undefined {
  if (row.entry_type === "text") return row.bare
  if (row.entry_type !== "object") return undefined
  const status = parseJsonColumn(row.status_json)
  const statusCode = parseJsonColumn(row.status_code_json)
  const entry: { status?: string; statusCode?: number } = {}
  if (typeof status === "string") entry.status = status
  if (typeof statusCode === "number") entry.statusCode = statusCode
  return entry
}

function readSnapshotResults(tx: KVStore, runId: string): RunSnapshotResultRow[] {
  const rows = tx.query<RunSnapshotResultRowQuery>(
    "SELECT result_json -> '$.nodeId' AS node_id_json, result_json -> '$.status' AS status_json, " +
      "result_json -> '$.duration' AS duration_json, result_json -> '$.response.statusCode' AS status_code_json, " +
      "result_json -> '$.expectedStatus' AS expected_status_json " +
      `FROM ${RESULT_METADATA} WHERE run_id = ? ORDER BY rowid`,
    [runId],
  )
  const results: RunSnapshotResultRow[] = []
  for (const row of rows) {
    // Same leaf schemas as RunResultSchema, checked in TS because SQLite's
    // `->` maps JSON true to integer 1 in typed accessors. A row invalid only
    // in fields this read no longer selects (an unknown key under `.strict()`,
    // bad attempts/scripts/browser/timestamps/assertions) is dropped by
    // normalizeRunResults but kept here; the runner never writes such rows.
    const nodeId = RunResultSchema.shape.nodeId.safeParse(parseJsonColumn(row.node_id_json))
    const status = RunResultSchema.shape.status.safeParse(parseJsonColumn(row.status_json))
    const duration = RunResultSchema.shape.duration.safeParse(parseJsonColumn(row.duration_json))
    const expectedValue = row.expected_status_json === null ? undefined : parseJsonColumn(row.expected_status_json)
    const expectedStatus = RunResultSchema.shape.expectedStatus.safeParse(expectedValue)
    if (!nodeId.success || !status.success || !duration.success || !expectedStatus.success) continue
    const statusCode = parseJsonColumn(row.status_code_json)
    results.push({
      nodeId: nodeId.data,
      status: status.data,
      duration: duration.data,
      ...(typeof statusCode === "number" ? { statusCode } : {}),
      ...(expectedStatus.data !== undefined ? { expectedStatus: expectedStatus.data } : {}),
    })
  }
  return results
}

function normalizeRunResults(value: unknown): RunResult[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!isRecord(item)) return []
    const assertions = Array.isArray(item["assertions"])
      ? item["assertions"].flatMap((assertion, index) => {
          const current = AssertionEvaluationSchema.safeParse(assertion)
          if (current.success) return [current.data]
          if (!isRecord(assertion)) return []
          const outcome = assertion["outcome"] === "pass" ? "pass" as const : "fail" as const
          return [{
            ruleIndex: index,
            source: "prev" as const,
            path: "",
            operator: "equals" as const,
            sourceNodeId: null,
            expectedState: "legacy" as const,
            expectedType: null,
            actualState: "not-evaluated" as const,
            actualType: null,
            outcome,
            reasonCode: "legacy-result" as const,
          }]
        })
      : item["assertions"] === null
        ? null
        : undefined
    const candidate = {
      ...item,
      ...(assertions === undefined ? {} : { assertions }),
    }
    const parsed = RunResultSchema.safeParse(candidate)
    return parsed.success ? [parsed.data] : []
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

interface RunSummaryQueryRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly workflow_id: string
  readonly status: string
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly workflow_rev: number | null
  readonly createdAt: string
  readonly updatedAt: string
  /** The metadata leaves the summary needs, lifted in SQL; NULL when absent. */
  readonly trigger: SqliteValue
  readonly duration: SqliteValue
  readonly failed_nodes_json: string | null
  readonly iteration_json: string | null
  readonly started_by_json: string | null
  readonly resume_from_run_id: SqliteValue
  readonly node_count: number | null
}

interface RecentRunQueryRow extends SqliteRow {
  readonly id: string
  readonly workflow_id: string
  readonly status: string
  readonly createdAt: string
  readonly startedAt: string | null
  readonly workflow_rev: number | null
  readonly trigger: SqliteValue
  readonly duration: SqliteValue
  readonly environment_id: SqliteValue
  readonly failure_message: SqliteValue
  readonly error: SqliteValue
  readonly started_by_json: string | null
  readonly run_count: number
  readonly failed_count: number
  readonly live_count: number
  readonly group_started: string | null
  readonly group_completed: string | null
}

interface PassingRunQueryRow extends SqliteRow {
  readonly workflow_id: string
  readonly run_count: number
  readonly at: string
  readonly group_started: string | null
  readonly group_completed: string | null
  readonly environment_id: SqliteValue
  readonly own_duration: SqliteValue
}

interface NodeTimingQueryRow extends SqliteRow {
  readonly run_id: string
  readonly node_id: SqliteValue
  readonly status: SqliteValue
  readonly duration_ms: SqliteValue
  readonly step_order: number
}

interface PassingNodeQueryRow extends SqliteRow {
  readonly node_id: SqliteValue
  readonly duration_ms: SqliteValue
}

interface OperationNodeTimingQueryRow extends SqliteRow {
  readonly run_id: string
  readonly workflow_id: string
  readonly at: string
  readonly environment_id: SqliteValue
  readonly node_id: SqliteValue
  readonly status: SqliteValue
  readonly duration_ms: SqliteValue
}

interface NodeSelectionHeaderRow extends SqliteRow {
  readonly id: string
  readonly workflow_id: string
  readonly status: string
}

interface NodeResultJsonRow extends SqliteRow {
  readonly result_json: string
}

interface RunSnapshotHeaderRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly workflow_id: string
  readonly status: string
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly duration_json: string | null
  readonly error_json: string | null
  readonly failure_message_json: string | null
}

interface RunSnapshotStatusRow extends SqliteRow {
  readonly node_id: string
  readonly entry_type: string | null
  readonly bare: string
  readonly status_json: string | null
  readonly status_code_json: string | null
}

interface RunSnapshotResultRowQuery extends SqliteRow {
  readonly node_id_json: string | null
  readonly status_json: string | null
  readonly duration_json: string | null
  readonly status_code_json: string | null
  readonly expected_status_json: string | null
}

function rowToNodeTiming(row: NodeTimingQueryRow): RunNodeTimingRow | null {
  const status = RunnerNodeStatusSchema.safeParse(row.status)
  if (
    typeof row.node_id !== "string" ||
    row.node_id.length === 0 ||
    !status.success ||
    typeof row.duration_ms !== "number" ||
    !Number.isFinite(row.duration_ms) ||
    row.duration_ms < 0
  ) {
    return null
  }
  return {
    runId: row.run_id,
    nodeId: row.node_id,
    status: status.data,
    durationMs: row.duration_ms,
    order: row.step_order,
  }
}

function rowToPassingNodeDuration(row: PassingNodeQueryRow): PassingNodeDurationRow | null {
  if (
    typeof row.node_id !== "string" ||
    row.node_id.length === 0 ||
    typeof row.duration_ms !== "number" ||
    !Number.isFinite(row.duration_ms) ||
    row.duration_ms < 0
  ) {
    return null
  }
  return { nodeId: row.node_id, durationMs: row.duration_ms }
}

function rowToOperationNodeTiming(row: OperationNodeTimingQueryRow): OperationNodeTimingRow | null {
  const status = RunnerNodeStatusSchema.safeParse(row.status)
  if (
    typeof row.node_id !== "string" ||
    row.node_id.length === 0 ||
    !status.success ||
    typeof row.duration_ms !== "number" ||
    !Number.isFinite(row.duration_ms) ||
    row.duration_ms < 0
  ) {
    return null
  }
  return {
    runId: row.run_id,
    workflowId: row.workflow_id,
    nodeId: row.node_id,
    status: status.data,
    durationMs: row.duration_ms,
    environmentId: typeof row.environment_id === "string" ? row.environment_id : null,
    at: row.at,
  }
}

function rowToPassingRun(row: PassingRunQueryRow): PassingRunRow | null {
  const ownDuration = typeof row.own_duration === "number" ? row.own_duration : null
  const durationMs =
    row.run_count > 1
      ? row.group_started !== null && row.group_completed !== null
        ? Math.max(0, Date.parse(row.group_completed) - Date.parse(row.group_started))
        : null
      : ownDuration
  if (durationMs === null || Number.isNaN(durationMs)) return null
  return {
    workflowId: row.workflow_id,
    environmentId: typeof row.environment_id === "string" ? row.environment_id : null,
    at: row.at,
    durationMs,
  }
}

function rowToRecentRun(row: RecentRunQueryRow): RecentRunRow {
  const grouped = row.run_count > 1
  const status: Run["status"] = row.live_count > 0 ? "running" : row.failed_count > 0 ? "failed" : (row.status as Run["status"])
  const ownDuration = typeof row.duration === "number" ? row.duration : null
  const groupDuration =
    row.group_started !== null && row.group_completed !== null && row.live_count === 0
      ? Math.max(0, Date.parse(row.group_completed) - Date.parse(row.group_started))
      : null
  const failure = typeof row.failure_message === "string" ? row.failure_message : typeof row.error === "string" ? row.error : null
  return {
    runId: row.id,
    workflowId: row.workflow_id,
    status,
    trigger: row.trigger === "schedule" ? "schedule" : "manual",
    createdAt: row.createdAt,
    startedAt: grouped ? row.group_started : row.startedAt,
    duration: grouped ? groupDuration : ownDuration === null ? null : Math.max(0, ownDuration),
    environmentId: typeof row.environment_id === "string" ? row.environment_id : null,
    startedBy: normalizeStartedBy(parseJsonColumn(row.started_by_json)),
    failureMessage: failure,
    workflowRev: row.workflow_rev,
    iterationCount: row.run_count,
  }
}

interface LatestRunRow extends SqliteRow {
  readonly workflow_id: string
  readonly id: string
  readonly status: string
}

/** One row per workflow: its newest run, picked with a window function over the named workflows. */
function latestRunsSql(workflowCount: number): string {
  return (
    "SELECT workflow_id, id, status FROM (" +
    "SELECT workflow_id, id, status, row_number() OVER (PARTITION BY workflow_id ORDER BY createdAt DESC, id DESC) AS position " +
    `FROM runs WHERE workspace_id = ? AND ${SHOWN} AND workflow_id IN (${Array(workflowCount).fill("?").join(", ")})` +
    ") WHERE position = 1"
  )
}

/** Leaves out the runs of a workflow the open branch does not have. */
const NOT_PARKED = "workflow_id NOT IN (SELECT id FROM workflows WHERE parked = 1)"

/**
 * Leaves out runs made on a branch other than the open one, so a failing feature
 * does not show on main. A run with no branch, and every run of an untracked
 * workspace, stays. Binds the workspace id; the subquery does not look at the
 * run, so it runs once per statement. A run asked for by id, and retention, see
 * every branch.
 */
const ON_OPEN_BRANCH = "(branch IS NULL OR branch = coalesce((SELECT branch FROM workspace_git WHERE workspace_id = ?), branch))"

/** What every list, aggregate and per-row delete sees: the open branch's runs of workflows it has. Binds the workspace id. */
const SHOWN = `${NOT_PARKED} AND ${ON_OPEN_BRANCH}`

/**
 * What Clear history deletes: the open branch's runs, and those with no branch
 * only while the main branch is open. Everything in an untracked workspace.
 * Binds the workspace id.
 */
const CLEARED_ON_OPEN_BRANCH =
  "coalesce((SELECT CASE WHEN runs.branch IS NULL THEN coalesce(g.branch = g.base_branch, 0) ELSE g.branch = runs.branch END " +
  "FROM workspace_git g WHERE g.workspace_id = ?), 1)"

function runHistoryFilterClauses(
  workspaceId: string,
  filters: RunHistoryFilters,
): { clauses: string[]; params: (string | number)[] } {
  const clauses = ["workspace_id = ?", SHOWN]
  const params: (string | number)[] = [workspaceId, workspaceId]
  if (filters.workflowId !== undefined) {
    clauses.push("workflow_id = ?")
    params.push(filters.workflowId)
  }
  if (filters.status !== undefined) {
    clauses.push("status = ?")
    params.push(filters.status)
  }
  return { clauses, params }
}

function rowToRunSummary(row: RunSummaryQueryRow): RunSummaryRow {
  const stored = row.failed_nodes_json === null ? null : parseJson<unknown>(row.failed_nodes_json)
  const failedNodes = Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : []
  const trigger = row.trigger === "schedule" ? "schedule" : "manual"
  return {
    runId: row.id,
    workspaceId: row.workspace_id,
    workflowId: row.workflow_id,
    status: row.status as Run["status"],
    trigger,
    startedBy: normalizeStartedBy(parseJsonColumn(row.started_by_json)),
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    duration: typeof row.duration === "number" ? row.duration : null,
    failedNodes,
    failedNodeCount: failedNodes.length,
    nodeCount: row.node_count ?? 0,
    iteration: normalizeIteration(parseJsonColumn(row.iteration_json)),
    resumeFromRunId: typeof row.resume_from_run_id === "string" ? row.resume_from_run_id : null,
    workflowRev: row.workflow_rev,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
