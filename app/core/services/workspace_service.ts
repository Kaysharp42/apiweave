import { slugify } from "@shared/text/slugify"
import type { Workspace } from "@shared/types/Workspace"
import type { WorkspaceListOrder } from "@shared/types/WorkspaceListOrder"
import { MAX_SLUG_LENGTH } from "@shared/workspace-repo/format"
import type { WorkflowRepository, WorkspaceRepository, WorkspaceUpdate } from "../repositories"
import { ConflictError, NotFoundError, ValidationError } from "../ipc/errors"
import type { ScopeResolver } from "./scope_resolver"

/** Input for creating a workspace. `slug` is derived from `name` when omitted. */
export interface WorkspaceCreateInput {
  readonly name: string
  readonly slug?: string
  readonly description?: string | null
  readonly isPersonal?: boolean
}

/**
 * Workspace management for the single local owner, who sees every workspace
 * that exists. Existence-hiding is preserved through
 * `scopeResolver` on the by-id operations.
 */
export class WorkspaceService {
  constructor(
    private readonly workspaces: WorkspaceRepository,
    // Only needed by `delete`, to announce the workflows the workspace takes
    // with it — see the comment there.
    private readonly workflows: WorkflowRepository,
    private readonly scopeResolver: ScopeResolver,
  ) {}

  async list(): Promise<readonly Workspace[]> {
    return this.workspaces.listAll()
  }

  async create(input: WorkspaceCreateInput): Promise<Workspace> {
    // The personal workspace is asked for by name, only by the app's first run:
    // a create that leaves `isPersonal` out (an agent's, a dialog's) is a new
    // workspace, never the personal one handed back.
    //
    // Idempotent personal workspace: the local owner has exactly one. A first-run
    // race (or any second `create({isPersonal: true})`) must not spawn a dupe —
    // the redirect keys off `slug === "personal"` and a second slug (`personal-2`)
    // isn't routable. better-sqlite3 is sync, so this guard is race-free.
    const wantPersonal = input.isPersonal === true
    if (wantPersonal) {
      const existing = this.workspaces.listAll().find((ws) => ws.isPersonal)
      if (existing !== undefined) return existing
    }

    return this.workspaces.create({
      name: input.name,
      slug: uniqueWorkspaceSlug(this.workspaces, input.slug ?? input.name),
      description: input.description ?? null,
      isPersonal: wantPersonal,
    })
  }

  async get(workspaceId: string): Promise<Workspace> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    // Resolver only confirms existence; re-read for the full aggregate.
    return this.workspaces.getById(workspaceId) as Workspace
  }

  async update(workspaceId: string, patch: WorkspaceUpdate): Promise<Workspace> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    if (patch.isPersonal !== undefined) this.assertPersonalInvariant(workspaceId, patch.isPersonal)
    const next: WorkspaceUpdate = patch.slug ? { ...patch, slug: uniqueWorkspaceSlug(this.workspaces, patch.slug, workspaceId) } : patch
    const updated = this.workspaces.update(workspaceId, next)
    if (updated === undefined) throw new NotFoundError(`workspace ${workspaceId} not found`)
    return updated
  }

  /**
   * Put the `named` records first in one of the workspace's lists, in the order
   * given; the others follow as they are. `listed` is the list as it stands.
   * Returns the whole new order.
   */
  async reorder(workspaceId: string, list: keyof WorkspaceListOrder, named: readonly string[], listed: readonly string[]): Promise<string[]> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const rest = new Set(listed)
    for (const id of named) {
      if (!rest.delete(id)) {
        throw new ValidationError(
          list === "projectOrder"
            ? `project ${id} is named twice or is not in this workspace`
            : `workflow ${id} is named twice, is not in this workspace, or is in a project (order those with projects_reorderWorkflows)`,
        )
      }
    }
    const order = [...named, ...rest]
    this.workspaces.setListOrder(workspaceId, { [list]: order })
    return order
  }

  async delete(workspaceId: string): Promise<void> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.workspaces.transaction(() => this.deleteLocally(workspaceId))
  }

  private deleteLocally(workspaceId: string): void {
    // Delete the workflows explicitly, before the workspace row. They would go
    // anyway by FK cascade, but a cascade fires no change events — so an open
    // canvas never hears that its workflow is gone and keeps autosaving into a
    // workspace that no longer exists. Going through the repository emits the
    // `delete` events the canvas already handles (`onDetached` closes the tab
    // with a notice) and leaves the cascade nothing to do.
    //
    // `includeAttached` so project-owned workflows are covered too.
    for (const workflow of this.workflows.listByWorkspace(workspaceId, true).items) {
      this.workflows.delete(workflow.workflowId)
    }
    this.workspaces.delete(workspaceId)
  }

  /** Enforces the 'exactly one personal workspace' invariant on update (create already enforces it). */
  private assertPersonalInvariant(workspaceId: string, wantPersonal: boolean): void {
    const others = this.workspaces.listAll().filter((ws) => ws.workspaceId !== workspaceId)
    if (wantPersonal) {
      if (others.some((ws) => ws.isPersonal)) {
        throw new ConflictError("another workspace is already the personal workspace")
      }
    } else {
      if (!others.some((ws) => ws.isPersonal)) {
        throw new ConflictError("cannot unset the only personal workspace")
      }
    }
  }
}

/** Derive a URL-safe slug and disambiguate against existing workspaces; `selfId` is a workspace allowed to keep its own slug. */
export function uniqueWorkspaceSlug(workspaces: WorkspaceRepository, source: string, selfId?: string): string {
  // The same slug a record file's name uses, so a long untrusted name cannot grow the base without bound.
  const base = slugify(source, "workspace").slice(0, MAX_SLUG_LENGTH).replace(/-+$/, "")
  let candidate = base
  let suffix = 2
  while (true) {
    const clash = workspaces.getBySlug(candidate)
    if (clash === undefined || clash.workspaceId === selfId) return candidate
    candidate = `${base}-${suffix}`
    suffix += 1
  }
}
