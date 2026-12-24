import type { StorageUsage } from "@shared/types/StorageUsage"
import type { Database, BetterSqlite3Factory } from "./sqlite-types"

/** The part of {@link StorageUsage} that lives in the database file. */
export type DatabaseUsage = Pick<StorageUsage, "runs" | "screenshots" | "footage" | "freeBytes">

const RUN_TABLES = ["runs", "run_node_results", "run_node_statuses", "run_node_blobs", "run_blobs"]
const LIVE = "(SELECT id FROM runs WHERE status IN ('pending', 'running'))"

/**
 * Sizes are the pages each table and its indexes occupy (`dbstat`), less what
 * live runs hold, which no purge deletes. It walks the whole file, so the app
 * calls it on a worker thread ({@link readDatabaseUsageFromFile}).
 */
export function readDatabaseUsage(database: Database): DatabaseUsage {
  const one = (sql: string): number => (database.prepare(sql).get() as { n: number }).n
  const pages = new Map(
    (
      database
        .prepare(
          "SELECT s.tbl_name AS name, sum(d.pgsize) AS bytes FROM dbstat d JOIN sqlite_schema s ON s.name = d.name " +
            "WHERE d.aggregate = TRUE GROUP BY s.tbl_name",
        )
        .all() as { name: string; bytes: number }[]
    ).map((row) => [row.name, row.bytes]),
  )
  const runs = one("SELECT count(*) AS n FROM runs WHERE status NOT IN ('pending', 'running')")
  const artifacts = (what: string, kind: string): number =>
    one(`SELECT ${what} AS n FROM run_artifacts WHERE kind = '${kind}' AND run_id NOT IN ${LIVE}`)
  const screenshots = artifacts("count(*)", "screenshot")
  const footageBytes = artifacts("coalesce(sum(length(body)), 0)", "footage")
  const liveRunBytes = (): number =>
    one(`SELECT coalesce(sum(octet_length(result_json)), 0) AS n FROM run_node_results WHERE run_id IN ${LIVE}`) +
    one(
      `SELECT coalesce(sum(length(body)), 0) AS n FROM run_blobs WHERE hash IN (SELECT hash FROM run_node_blobs WHERE run_id IN ${LIVE})`,
    ) +
    one(`SELECT coalesce(sum(octet_length(entry_json)), 0) AS n FROM run_node_statuses WHERE run_id IN ${LIVE}`) +
    one(
      "SELECT coalesce(sum(octet_length(extracted_variables_json) + octet_length(response_metadata_json)), 0) AS n " +
        "FROM runs WHERE status IN ('pending', 'running')",
    )
  const liveArtifactBytes = (): number =>
    one(`SELECT coalesce(sum(length(body)), 0) AS n FROM run_artifacts WHERE run_id IN ${LIVE}`)
  const tableBytes = (names: readonly string[]): number =>
    names.reduce((sum, name) => sum + (pages.get(name) ?? 0), 0)
  return {
    runs: { count: runs, bytes: runs === 0 ? 0 : Math.max(0, tableBytes(RUN_TABLES) - liveRunBytes()) },
    screenshots: {
      count: screenshots,
      bytes: screenshots === 0 ? 0 : Math.max(0, tableBytes(["run_artifacts"]) - liveArtifactBytes() - footageBytes),
    },
    footage: { count: artifacts("count(*)", "footage"), bytes: footageBytes },
    freeBytes:
      one("SELECT freelist_count AS n FROM pragma_freelist_count") * one("SELECT page_size AS n FROM pragma_page_size"),
  }
}

/** Read on a connection of its own that can write nothing. */
export function readDatabaseUsageFromFile(databasePath: string): DatabaseUsage {
  const sqliteFactory: BetterSqlite3Factory = require("better-sqlite3")
  const database = new sqliteFactory(databasePath, { readonly: true })
  try {
    return readDatabaseUsage(database)
  } finally {
    database.close()
  }
}
