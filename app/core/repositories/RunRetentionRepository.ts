import type { StorageSettings } from "@shared/types/StorageSettings"
import type { KVStore, SqliteRow, SqliteValue } from "../db"
import { RESULT_METADATA } from "../db/node_metadata"

/** The limits that decide which runs, screenshots and moving pictures are kept. */
export type RunLimits = Pick<StorageSettings, "runsPerWorkflow" | "runMaxAgeDays" | "passedScreenshotRuns" | "keepFootage">

const TERMINAL = "('completed', 'failed', 'cancelled', 'interrupted')"

/** A data-driven or load run's iterations share `iteration.groupId` and count as one run. */
const group = (table: string): string =>
  `coalesce(${table}.response_metadata_json ->> '$.iteration.groupId', ${table}.id)`

/** A workflow's run groups, newest first by `position`. Binds the workflow id. */
const RANKED =
  `WITH g AS (SELECT ${group("runs")} AS run_group, max(createdAt) AS newest, max(id) AS newest_id, ` +
  "sum(status IN ('pending', 'running')) AS live FROM runs WHERE workflow_id = ? GROUP BY run_group), " +
  "ranked AS (SELECT run_group, newest, live, row_number() OVER (ORDER BY newest DESC, newest_id DESC) AS position FROM g) "

/**
 * Finished runs outside the newest N groups, or whose whole group is older than
 * the age limit and has no live member.
 */
const EXPIRED_RUNS =
  `SELECT id FROM runs WHERE workflow_id = ? AND status IN ${TERMINAL} AND ${group("runs")} IN ` +
  "(SELECT run_group FROM ranked WHERE position > ? OR (live = 0 AND newest < ?))"

/**
 * Passed steps' screenshots of finished runs outside the newest K groups. A step
 * with no result, or one that did not pass, is failed evidence and stays with its
 * run. A rerun copies earlier results, screenshot id included, so one a kept
 * rerun still shows stays too.
 */
const OLD_PASSED_SCREENSHOTS =
  "SELECT a.id FROM runs r CROSS JOIN run_artifacts a ON a.run_id = r.id AND a.kind = 'screenshot' " +
  `CROSS JOIN ${RESULT_METADATA} n ON n.run_id = a.run_id AND n.node_id = a.node_id ` +
  `WHERE r.workflow_id = ? AND r.status IN ${TERMINAL} AND ${group("r")} IN (SELECT run_group FROM ranked WHERE position > ?) ` +
  "AND n.result_json ->> '$.status' = 'passed' AND a.id NOT IN (" +
  `SELECT k.result_json ->> '$.browser.screenshotArtifactId' FROM runs kr CROSS JOIN ${RESULT_METADATA} k ON k.run_id = kr.id ` +
  "WHERE kr.workflow_id = ? AND kr.response_metadata_json ->> '$.resumeFromRunId' IS NOT NULL " +
  `AND ${group("kr")} IN (SELECT run_group FROM ranked WHERE position <= ?) ` +
  "AND k.result_json ->> '$.browser.screenshotArtifactId' IS NOT NULL)"

/** A workflow's finished runs that hold moving pictures, newest first. Binds the workflow id. */
const FILMED_RUNS =
  `SELECT id FROM runs WHERE workflow_id = ? AND status IN ${TERMINAL} ` +
  "AND EXISTS (SELECT 1 FROM run_artifacts f WHERE f.run_id = runs.id AND f.kind = 'footage')"
const NEWEST = "ORDER BY createdAt DESC, id DESC LIMIT 1"

/** Moving pictures of every finished run but the last one and the last that passed. Binds the workflow id three times. */
const OLD_FOOTAGE =
  `SELECT id FROM run_artifacts WHERE kind = 'footage' AND run_id IN (${FILMED_RUNS}) ` +
  `AND run_id NOT IN (${FILMED_RUNS} ${NEWEST}) AND run_id NOT IN (${FILMED_RUNS} AND status = 'completed' ${NEWEST})`
/** Every finished run's. Binds the workflow id. */
const ALL_FOOTAGE = `SELECT id FROM run_artifacts WHERE kind = 'footage' AND run_id IN (${FILMED_RUNS})`

/**
 * What run history and screenshot limits delete. Live runs are never selected.
 * Node results, statuses and artifacts go with their run by cascade.
 */
export class RunRetentionRepository {
  public constructor(private readonly store: KVStore) {}

  /** Apply every limit to one workflow. */
  public prune(workflowId: string, limits: RunLimits): void {
    this.store.delete(`${RANKED}DELETE FROM runs WHERE id IN (${EXPIRED_RUNS})`, expiredParams(workflowId, limits))
    this.store.delete(`DELETE FROM run_artifacts WHERE id IN (${footageSql(limits)})`, footageParams(workflowId, limits))
    if (limits.passedScreenshotRuns === null) return
    this.store.delete(
      `${RANKED}DELETE FROM run_artifacts WHERE id IN (${OLD_PASSED_SCREENSHOTS})`,
      screenshotParams(workflowId, limits.passedScreenshotRuns),
    )
  }

  public workflowIds(): readonly string[] {
    return this.store.query<{ id: string } & SqliteRow>("SELECT DISTINCT workflow_id AS id FROM runs").map((row) => row.id)
  }

  public expiredRunIds(workflowId: string, limits: RunLimits): readonly string[] {
    return this.ids(`${RANKED}${EXPIRED_RUNS}`, expiredParams(workflowId, limits))
  }

  public oldScreenshotIds(workflowId: string, limits: RunLimits): readonly string[] {
    if (limits.passedScreenshotRuns === null) return []
    return this.ids(`${RANKED}${OLD_PASSED_SCREENSHOTS}`, screenshotParams(workflowId, limits.passedScreenshotRuns))
  }

  public oldFootageIds(workflowId: string, limits: RunLimits): readonly string[] {
    return this.ids(footageSql(limits), footageParams(workflowId, limits))
  }

  /** Every screenshot the limits would remove, those leaving with their run included. */
  public countExpiredScreenshots(workflowId: string, limits: RunLimits): number {
    const passed = limits.passedScreenshotRuns
    const row = this.store.get<{ n: number } & SqliteRow>(
      `${RANKED}SELECT count(*) AS n FROM (SELECT id FROM run_artifacts WHERE kind = 'screenshot' AND run_id IN (${EXPIRED_RUNS})` +
        (passed === null ? "" : ` UNION ${OLD_PASSED_SCREENSHOTS}`) +
        ")",
      [...expiredParams(workflowId, limits), ...(passed === null ? [] : screenshotParams(workflowId, passed).slice(1))],
    )
    return row?.n ?? 0
  }

  public finishedRunIds(): readonly string[] {
    return this.ids(`SELECT id FROM runs WHERE status IN ${TERMINAL}`, [])
  }

  public finishedArtifactIds(kind: "screenshot" | "footage"): readonly string[] {
    return this.ids(`SELECT a.id FROM run_artifacts a JOIN runs r ON r.id = a.run_id WHERE a.kind = ? AND r.status IN ${TERMINAL}`, [kind])
  }

  public deleteRuns(ids: readonly string[]): number {
    return this.store.delete(`DELETE FROM runs WHERE status IN ${TERMINAL} AND id IN (${marks(ids)})`, [...ids]).changes
  }

  public deleteArtifacts(ids: readonly string[]): number {
    return this.store.delete(`DELETE FROM run_artifacts WHERE id IN (${marks(ids)})`, [...ids]).changes
  }

  private ids(sql: string, params: SqliteValue[]): readonly string[] {
    return this.store.query<{ id: string } & SqliteRow>(sql, params).map((row) => row.id)
  }
}

const footageSql = ({ keepFootage }: RunLimits): string => (keepFootage ? OLD_FOOTAGE : ALL_FOOTAGE)
const footageParams = (workflowId: string, { keepFootage }: RunLimits): SqliteValue[] =>
  keepFootage ? [workflowId, workflowId, workflowId] : [workflowId]

const marks = (ids: readonly string[]): string => ids.map(() => "?").join(", ")

/** For {@link RANKED} then {@link EXPIRED_RUNS}. No age limit: nothing sorts below ''. */
function expiredParams(workflowId: string, { runsPerWorkflow, runMaxAgeDays }: RunLimits): SqliteValue[] {
  const cutoff = runMaxAgeDays === null ? "" : new Date(Date.now() - runMaxAgeDays * 86_400_000).toISOString()
  return [workflowId, workflowId, runsPerWorkflow, cutoff]
}

/** For {@link RANKED} then {@link OLD_PASSED_SCREENSHOTS}. */
function screenshotParams(workflowId: string, keptRuns: number): SqliteValue[] {
  return [workflowId, workflowId, keptRuns, workflowId, keptRuns]
}
