import type { KVStore, SqliteRow } from "../db"
import type { Collection } from "@shared/types/Collection"
import type { WorkflowOrderItem } from "@shared/types/WorkflowOrderItem"
import { inSavedOrder } from "@shared/order/saved_order"
import { slugify } from "@shared/text/slugify"
import { generateId } from "../id"
import { deleteRow, moveToWorkspace, mustExist, parkRow, parseJson, removeFromWorkspace, toJson } from "./helpers"
import { readListOrder } from "./list_order"
import { holdNotificationsUntilCommit, notifyWorkspaceWrite, type WorkspaceWriteObserver } from "./transactionNotifications"

export type CollectionCreate = Pick<Collection, "workspaceId" | "name"> &
  Partial<Pick<Collection, "collectionId" | "description" | "color" | "workflowOrder">>

export type CollectionUpdate = Partial<
  Pick<Collection, "name" | "description" | "color" | "workflowCount" | "workflowOrder">
>

const COLUMNS = "id, workspace_id, name, workflow_ids_json, settings_json, rev, createdAt, updatedAt"

interface CollectionRow extends SqliteRow {
  readonly id: string
  readonly workspace_id: string
  readonly name: string
  readonly workflow_ids_json: string
  readonly settings_json: string
  readonly rev: number
  readonly createdAt: string
  readonly updatedAt: string
}

interface CollectionSettings {
  readonly description: string | null
  readonly color: string | null
  readonly workflowCount: number
}

export class CollectionRepository {
  /** `onChanged` hears the workspace of every committed write, as `WorkflowRepository`'s observer does. */
  public constructor(
    private readonly store: KVStore,
    private readonly onChanged?: WorkspaceWriteObserver,
  ) {}

  /**
   * Same contract as `WorkflowRepository.transaction`: notifications raised by
   * any repository over this store wait for the outermost commit. Project
   * import runs `workflows.create` inside this transaction — without the
   * scope here, those creates would announce workflows an import rollback
   * disowns.
   */
  public transaction<T>(fn: () => T): T {
    return holdNotificationsUntilCommit(this.store, () => this.store.transaction(fn))
  }

  public create(input: CollectionCreate): Collection {
    const id = input.collectionId ?? generateId()
    const settings: CollectionSettings = {
      description: input.description ?? null,
      color: input.color ?? null,
      workflowCount: 0,
    }
    this.store.set(
      "INSERT INTO collections (id, workspace_id, scopeId, name, slug, workflow_ids_json, settings_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [id, input.workspaceId, input.workspaceId, input.name, slugify(input.name, id), toJson(input.workflowOrder ?? []), toJson(settings)],
    )
    const created = mustExist(this.getById(id), `collection ${id} missing after insert`)
    this.notifyChanged(input.workspaceId)
    return created
  }

  public getById(collectionId: string): Collection | undefined {
    const row = this.store.get<CollectionRow>(`SELECT ${COLUMNS} FROM collections WHERE id = ? AND parked = 0`, [collectionId])
    return row === undefined ? undefined : rowToCollection(row)
  }

  /** A workspace's projects in its saved order, those it does not name first, newest first. */
  public listByWorkspace(workspaceId: string): { items: readonly Collection[]; total: number } {
    const newestFirst = this.store
      .query<CollectionRow>(
        `SELECT ${COLUMNS} FROM collections WHERE workspace_id = ? AND parked = 0 ORDER BY createdAt DESC, id DESC`,
        [workspaceId],
      )
      .map(rowToCollection)
    const items = inSavedOrder(newestFirst, readListOrder(this.store, workspaceId).projectOrder, (project) => project.collectionId)
    return { items, total: items.length }
  }

  public update(collectionId: string, patch: CollectionUpdate): Collection | undefined {
    const existing = this.getById(collectionId)
    if (existing === undefined) {
      return undefined
    }
    const merged: Collection = { ...existing, ...patch }
    const settings: CollectionSettings = {
      description: merged.description ?? null,
      color: merged.color ?? null,
      workflowCount: merged.workflowCount,
    }
    this.store.set(
      "UPDATE collections SET name = ?, slug = ?, workflow_ids_json = ?, settings_json = ? WHERE id = ?",
      [merged.name, slugify(merged.name, collectionId), toJson(merged.workflowOrder), toJson(settings), collectionId],
    )
    this.notifyChanged(existing.workspaceId)
    return this.getById(collectionId)
  }

  public setWorkflowCount(collectionId: string, count: number): Collection | undefined {
    return this.update(collectionId, { workflowCount: Math.max(0, count) })
  }

  public incrementWorkflowCount(collectionId: string): Collection | undefined {
    const existing = this.getById(collectionId)
    if (existing === undefined) {
      return undefined
    }
    return this.update(collectionId, { workflowCount: existing.workflowCount + 1 })
  }

  public decrementWorkflowCount(collectionId: string): Collection | undefined {
    const existing = this.getById(collectionId)
    if (existing === undefined) {
      return undefined
    }
    return this.update(collectionId, { workflowCount: Math.max(0, existing.workflowCount - 1) })
  }

  /**
   * Reassign the owning workspace. Deliberately NOT a field of
   * {@link CollectionUpdate} — see the matching note on
   * `WorkflowRepository.setWorkspace`. `scopeId` mirrors `workspace_id` on a
   * workspace-scoped row (see `create`), so the two move together.
   */
  public setWorkspace(collectionId: string, workspaceId: string): Collection | undefined {
    if (!moveToWorkspace(this.store, "collections", collectionId, workspaceId, this.notifyChanged)) return undefined
    // Branch names belong to the workspace left behind: kept, they would hide the history in the new one.
    this.store.set("UPDATE project_runs SET branch = NULL WHERE project_id = ?", [collectionId])
    // Its schedule's environment and what it allowed to be sent are of the old workspace too.
    this.store.set("UPDATE project_schedules SET enabled = 0, next_at = NULL, consent_json = '[]' WHERE project_id = ?", [collectionId])
    return this.getById(collectionId)
  }

  public delete(collectionId: string): boolean {
    return removeFromWorkspace(this.store, "collections", collectionId, deleteRow, this.notifyChanged)
  }

  /** Set it aside: the open branch does not have it, and another one may. */
  public park(collectionId: string): boolean {
    return removeFromWorkspace(this.store, "collections", collectionId, parkRow, this.notifyChanged)
  }

  private readonly notifyChanged = (workspaceId: string): void => {
    notifyWorkspaceWrite(this.store, this.onChanged, workspaceId, "collection-notify")
  }
}

function rowToCollection(row: CollectionRow): Collection {
  const settings = parseJson<CollectionSettings>(row.settings_json)
  const workflowOrder = parseJson<readonly WorkflowOrderItem[]>(row.workflow_ids_json)
  return {
    collectionId: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: settings.description,
    color: settings.color,
    workflowCount: settings.workflowCount,
    workflowOrder: [...workflowOrder],
    rev: row.rev,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
