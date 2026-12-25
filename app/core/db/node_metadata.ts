import type { SqliteValue } from "./sqlite-types"

// Keep the full JSON for history. Only metadata queries need a shallow copy
// when SQLite can't parse a deeply nested response, request or status.
export const RESULT_METADATA = `(SELECT rowid, run_id, node_id,
  CASE WHEN json_valid(result_json) THEN result_json ELSE node_metadata(result_json) END AS result_json
  FROM run_node_results)`
export const STATUS_METADATA = `(SELECT rowid, run_id, node_id,
  CASE WHEN json_valid(entry_json) THEN entry_json ELSE node_metadata(entry_json) END AS entry_json
  FROM run_node_statuses)`

export function nodeMetadata(text: SqliteValue): string | null {
  try {
    const row = JSON.parse(String(text))
    if (!row || typeof row !== "object" || Array.isArray(row)) return null
    return JSON.stringify({
      nodeId: row.nodeId,
      status: row.status,
      duration: row.duration,
      statusCode: row.statusCode,
      expectedStatus: row.expectedStatus,
      response: { statusCode: row.response?.statusCode },
      browser: { screenshotArtifactId: row.browser?.screenshotArtifactId },
    })
  } catch {
    return null
  }
}
