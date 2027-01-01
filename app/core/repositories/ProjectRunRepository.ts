import type { KVStore, SqliteRow } from "../db"
import { PROJECT_RUN_HISTORY_RETENTION_PER_PROJECT } from "../db"
import type { ProjectRun } from "@shared/types/ProjectRun"
import type { ProjectRunItem } from "@shared/types/ProjectRunItem"
import { generateId } from "../id"
import { getMapped, insertAndRead, parseJson, queryMapped, toJson } from "./helpers"

export interface ProjectRunCreate {
  readonly projectId: string
  readonly environmentId: string | null
  readonly items: readonly ProjectRunItem[]
  readonly trigger?: ProjectRun["trigger"]
}

/**
 * The row's columns, as the outer names a query selects them by. A project run
 * stores no workspace of its own (it moves with its project), so the workspace
 * is read from the project row it joins.
 */
const COLUMNS = "id, project_id, workspace_id, environment_id, \"trigger\", status, items_json, startedAt, finishedAt"
const QUALIFIED_COLUMNS =
  "p.id, p.project_id, c.workspace_id, p.environment_id, p.\"trigger\", p.status, p.items_json, p.startedAt, p.finishedAt"
const FROM_PROJECT = "project_runs p JOIN collections c ON c.id = p.project_id"
/** Leaves out project runs made on a branch other than the open one of the project's workspace, as run lists do. */
const ON_OPEN_BRANCH = "(p.branch IS NULL OR p.branch = coalesce((SELECT branch FROM workspace_git WHERE workspace_id = c.workspace_id), p.branch))"
const TERMINAL: ReadonlySet<ProjectRun["status"]> = new Set(["completed", "failed", "cancelled", "interrupted"])

interface ProjectRunRow extends SqliteRow {
  readonly id: string
  readonly project_id: string
  readonly workspace_id: string
  readonly environment_id: string | null
  readonly trigger: ProjectRun["trigger"]
  readonly status: string
  readonly items_json: string
  readonly startedAt: string
  readonly finishedAt: string | null
}

export class ProjectRunRepository {
  public constructor(private readonly store: KVStore) {}

  /** A project run starts `running`: it is created at the moment its first workflow is enqueued. */
  public create(input: ProjectRunCreate): ProjectRun {
    const id = generateId()
    return insertAndRead(
      this.store,
      "INSERT INTO project_runs (id, project_id, environment_id, \"trigger\", status, items_json, startedAt, branch) VALUES (?, ?, ?, ?, 'running', ?, ?, " +
        "(SELECT g.branch FROM collections c JOIN workspace_git g ON g.workspace_id = c.workspace_id WHERE c.id = ?))",
      [id, input.projectId, input.environmentId, input.trigger ?? "manual", toJson(input.items), new Date().toISOString(), input.projectId],
      () => this.getById(id),
      `project run ${id} missing after insert`,
    )
  }

  public getById(projectRunId: string): ProjectRun | undefined {
    return getMapped(this.store, `SELECT ${QUALIFIED_COLUMNS} FROM ${FROM_PROJECT} WHERE p.id = ?`, [projectRunId], rowToProjectRun)
  }

  /** Newest first. Retention keeps this bounded per project. */
  public listByProject(projectId: string): readonly ProjectRun[] {
    return queryMapped(
      this.store,
      `SELECT ${QUALIFIED_COLUMNS} FROM ${FROM_PROJECT} WHERE p.project_id = ? AND ${ON_OPEN_BRANCH} ORDER BY p.startedAt DESC, p.id DESC`,
      [projectId],
      rowToProjectRun,
    )
  }

  /**
   * The newest `perProject` runs of each named project, in ONE query, newest
   * first within each project. `environmentId` keeps only project runs against
   * that environment.
   */
  public listRecentByProjects(projectIds: readonly string[], perProject: number, environmentId?: string): readonly ProjectRun[] {
    if (projectIds.length === 0) return []
    const environmentClause = environmentId === undefined ? "" : " AND p.environment_id = ?"
    return queryMapped(
      this.store,
      `SELECT ${COLUMNS} FROM (SELECT ${QUALIFIED_COLUMNS}, row_number() OVER (PARTITION BY p.project_id ORDER BY p.startedAt DESC, p.id DESC) AS position ` +
        `FROM ${FROM_PROJECT} WHERE ${ON_OPEN_BRANCH} AND p.project_id IN (${projectIds.map(() => "?").join(", ")})${environmentClause}) WHERE position <= ? ` +
        "ORDER BY project_id, position",
      [...projectIds, ...(environmentId === undefined ? [] : [environmentId]), perProject],
      rowToProjectRun,
    )
  }

  public listNonTerminal(): readonly ProjectRun[] {
    return queryMapped(
      this.store,
      `SELECT ${QUALIFIED_COLUMNS} FROM ${FROM_PROJECT} WHERE p.status IN ('pending', 'running')`,
      [],
      rowToProjectRun,
    )
  }

  /**
   * Write the current status and items. A terminal status stamps `finishedAt`
   * and prunes the project's older finished runs past the retention cap.
   */
  public update(projectRunId: string, status: ProjectRun["status"], items: readonly ProjectRunItem[]): ProjectRun | undefined {
    const terminal = TERMINAL.has(status)
    this.store.transaction((tx) => {
      tx.set("UPDATE project_runs SET status = ?, items_json = ?, finishedAt = ? WHERE id = ?", [
        status,
        toJson(items),
        terminal ? new Date().toISOString() : null,
        projectRunId,
      ])
      if (terminal) {
        tx.delete(
          "DELETE FROM project_runs WHERE project_id = (SELECT project_id FROM project_runs WHERE id = ?) " +
            "AND status IN ('completed', 'failed', 'cancelled', 'interrupted') AND id NOT IN " +
            "(SELECT id FROM project_runs WHERE project_id = (SELECT project_id FROM project_runs WHERE id = ?) " +
            "ORDER BY startedAt DESC, id DESC LIMIT ?)",
          [projectRunId, projectRunId, PROJECT_RUN_HISTORY_RETENTION_PER_PROJECT],
        )
      }
    })
    return this.getById(projectRunId)
  }
}

function rowToProjectRun(row: ProjectRunRow): ProjectRun {
  return {
    projectRunId: row.id,
    projectId: row.project_id,
    workspaceId: row.workspace_id,
    environmentId: row.environment_id,
    trigger: row.trigger,
    status: row.status as ProjectRun["status"],
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    items: parseJson<ProjectRunItem[]>(row.items_json),
  }
}
