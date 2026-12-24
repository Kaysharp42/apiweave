import type { WorkspaceListOrder } from "@shared/types/WorkspaceListOrder"
import type { KVStore, SqliteRow } from "../db"
import { parseJson } from "./helpers"

interface ListOrderRow extends SqliteRow {
  readonly project_order: string
  readonly workflow_order: string
}

/** The order a workspace's lists are kept in; empty for one never ordered. */
export function readListOrder(store: KVStore, workspaceId: string): WorkspaceListOrder {
  const row = store.get<ListOrderRow>("SELECT project_order, workflow_order FROM workspaces WHERE id = ?", [workspaceId])
  if (row === undefined) return { projectOrder: [], workflowOrder: [] }
  return { projectOrder: parseJson<string[]>(row.project_order), workflowOrder: parseJson<string[]>(row.workflow_order) }
}
