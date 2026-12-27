// fallow-ignore-file code-duplication -- the row interface, the COLUMNS projection and the insert-then-mustExist(getById(id)) create are the shape every sibling repository carries: that mirroring is the convention (persistence models and SQLite rows intentionally track each other), not behaviour to extract, and a generic base repository is the abstraction this codebase deliberately does without. The clones are long-standing; this file is re-flagged only because origin and syncMode left it, which moved the fingerprint, not because new duplication was written. Two clone groups land on different line ranges and fallow 2.104 has no range form, so file-level is the narrowest marker available.
import type { KVStore, SqliteRow } from "../db"
import type { Workspace } from "@shared/types/Workspace"
import type { WorkspaceListOrder } from "@shared/types/WorkspaceListOrder"
import { generateId } from "../id"
import { deleteSetting, getSetting, setSetting } from "./settings_table"
import { mustExist, parseJson, toJson } from "./helpers"
import { readListOrder } from "./list_order"
import { holdNotificationsUntilCommit, notifyWorkspaceWrite, type WorkspaceWriteObserver } from "./transactionNotifications"

export type WorkspaceCreate = Pick<Workspace, "name" | "slug"> & Partial<Pick<Workspace, "workspaceId" | "description" | "isPersonal">>

export type WorkspaceUpdate = Partial<Pick<Workspace, "name" | "slug" | "description" | "isPersonal" | "deletedAt">>

const COLUMNS = "id, name, slug, settings_json, rev, createdAt, updatedAt"

interface WorkspaceRow extends SqliteRow {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly settings_json: string
  readonly rev: number
  readonly createdAt: string
  readonly updatedAt: string
}

interface WorkspaceSettings {
  readonly description: string | null
  readonly isPersonal: boolean
  readonly deletedAt: string | null
}

export class WorkspaceRepository {
  /** `onChanged` hears every committed create, update and delete, as `WorkflowRepository`'s observer does. */
  public constructor(
    private readonly store: KVStore,
    private readonly onChanged?: WorkspaceWriteObserver,
  ) {}

  /** Same contract as `WorkflowRepository.transaction`. */
  public transaction<T>(fn: () => T): T {
    return holdNotificationsUntilCommit(this.store, () => this.store.transaction(fn))
  }

  public create(input: WorkspaceCreate): Workspace {
    const id = input.workspaceId ?? generateId()
    const settings: WorkspaceSettings = {
      description: input.description ?? null,
      isPersonal: input.isPersonal ?? false,
      deletedAt: null,
    }
    this.store.set(
      "INSERT INTO workspaces (id, name, slug, settings_json) VALUES (?, ?, ?, ?)",
      [id, input.name, input.slug, toJson(settings)],
    )
    const created = mustExist(this.getById(id), `workspace ${id} missing after insert`)
    this.notifyChanged(id)
    return created
  }

  public getById(workspaceId: string): Workspace | undefined {
    const row = this.store.get<WorkspaceRow>(`SELECT ${COLUMNS} FROM workspaces WHERE id = ?`, [workspaceId])
    return row === undefined ? undefined : rowToWorkspace(row)
  }

  public getBySlug(slug: string): Workspace | undefined {
    const row = this.store.get<WorkspaceRow>(`SELECT ${COLUMNS} FROM workspaces WHERE slug = ?`, [slug])
    return row === undefined ? undefined : rowToWorkspace(row)
  }

  public listAll(): readonly Workspace[] {
    return this.store
      .query<WorkspaceRow>(`SELECT ${COLUMNS} FROM workspaces ORDER BY createdAt DESC, id DESC`)
      .map(rowToWorkspace)
  }

  public update(workspaceId: string, patch: WorkspaceUpdate): Workspace | undefined {
    const existing = this.getById(workspaceId)
    if (existing === undefined) {
      return undefined
    }
    const merged: Workspace = { ...existing, ...patch }
    const settings: WorkspaceSettings = {
      description: merged.description ?? null,
      isPersonal: merged.isPersonal,
      deletedAt: merged.deletedAt ?? null,
    }
    this.store.set(
      "UPDATE workspaces SET name = ?, slug = ?, settings_json = ? WHERE id = ?",
      [merged.name, merged.slug, toJson(settings), workspaceId],
    )
    this.notifyChanged(workspaceId)
    return this.getById(workspaceId)
  }

  public delete(workspaceId: string): boolean {
    const deleted = this.store.delete("DELETE FROM workspaces WHERE id = ?", [workspaceId]).changes > 0
    this.clearCodeFolder(workspaceId)
    // A repository opened later may carry the same id, and must not be trusted for it.
    deleteSetting(this.store, allowedRunFilesKey(workspaceId))
    if (deleted) this.notifyChanged(workspaceId)
    return deleted
  }

  /** Kept off {@link Workspace}: every read of a workspace would carry the id of everything in it. */
  public getListOrder(workspaceId: string): WorkspaceListOrder {
    return readListOrder(this.store, workspaceId)
  }

  public setListOrder(workspaceId: string, order: Partial<WorkspaceListOrder>): void {
    const current = this.getListOrder(workspaceId)
    const next = { ...current, ...order }
    const [projects, workflows] = [toJson(next.projectOrder), toJson(next.workflowOrder)]
    if (projects === toJson(current.projectOrder) && workflows === toJson(current.workflowOrder)) return
    this.store.set("UPDATE workspaces SET project_order = ?, workflow_order = ? WHERE id = ?", [projects, workflows, workspaceId])
    this.notifyChanged(workspaceId)
  }

  // The folder of the user's code is a path on this computer: kept in
  // `app_settings`, which no export and no workspace repository reads.
  public getCodeFolder(workspaceId: string): string | undefined {
    return getSetting(this.store, codeFolderKey(workspaceId))
  }

  public setCodeFolder(workspaceId: string, folder: string): void {
    setSetting(this.store, codeFolderKey(workspaceId), folder)
  }

  public clearCodeFolder(workspaceId: string): void {
    deleteSetting(this.store, codeFolderKey(workspaceId))
  }

  // What the user always lets the workspace's runs send. On this computer only,
  // like the code folder: a repository must not answer for the user.
  public getAllowedRunFiles(workspaceId: string): string | undefined {
    return getSetting(this.store, allowedRunFilesKey(workspaceId))
  }

  public setAllowedRunFiles(workspaceId: string, allowed: string): void {
    // Deleted while the question was open: nothing would remove the entry.
    if (this.getById(workspaceId) !== undefined) setSetting(this.store, allowedRunFilesKey(workspaceId), allowed)
  }

  private notifyChanged(workspaceId: string): void {
    notifyWorkspaceWrite(this.store, this.onChanged, workspaceId, "workspace-notify")
  }
}

const codeFolderKey = (workspaceId: string): string => `workspaces.code_folder.${workspaceId}`
const allowedRunFilesKey = (workspaceId: string): string => `workspaces.allowed_run_files.${workspaceId}`

function rowToWorkspace(row: WorkspaceRow): Workspace {
  const settings = parseJson<WorkspaceSettings>(row.settings_json)
  return {
    workspaceId: row.id,
    slug: row.slug,
    name: row.name,
    description: settings.description,
    isPersonal: settings.isPersonal,
    deletedAt: settings.deletedAt,
    rev: row.rev,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
