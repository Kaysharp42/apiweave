import type { Environment } from "@shared/types/Environment"
import type { JsonValue } from "@shared/types/JsonValue"
import { MAX_BASE_ENVIRONMENT_CHAIN_DEPTH } from "@shared/environments/environment_chain"
import type {
  EnvironmentCreate,
  EnvironmentRepository,
  EnvironmentUpdate,
  SecretRepository,
  WorkflowRepository,
} from "../repositories"
import { NotFoundError, ValidationError } from "../ipc/errors"
import type { ScopeResolver } from "./scope_resolver"

/** Workspace-scoped environment CRUD + variable ops. */
export class EnvironmentService {
  // fallow-ignore-next-line code-duplication -- constructor DI boilerplate that mirrors the sibling services (collection, workflow, run) by construction; the dependencies are different repositories and there is no behaviour here to extract
  constructor(
    private readonly environments: EnvironmentRepository,
    private readonly scopeResolver: ScopeResolver,
    // Optional so the existing single-argument-set construction in tests keeps
    // working. When absent, `detachReferences` degrades to clearing only the
    // sibling environments it can see, which is what a caller without a
    // workflow repository could have done anyway.
    private readonly workflows?: WorkflowRepository,
    private readonly secrets?: SecretRepository,
  ) {}

  async create(workspaceId: string, input: Omit<EnvironmentCreate, "workspaceId" | "environmentId">): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    if (input.baseEnvironmentId) {
      this.validateBaseEnvironment(workspaceId, undefined, input.baseEnvironmentId)
    }
    return this.environments.transaction(() => {
      if (input.isDefault === true) this.clearDefaults(workspaceId)
      return this.environments.create({ ...input, workspaceId })
    })
  }

  async get(workspaceId: string, environmentId: string): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.mustGet(workspaceId, environmentId)
  }

  async list(workspaceId: string): Promise<{ items: readonly Environment[]; total: number }> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    return this.environments.listByWorkspace(workspaceId)
  }

  async update(workspaceId: string, environmentId: string, patch: EnvironmentUpdate): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGet(workspaceId, environmentId)
    if (patch.baseEnvironmentId) {
      this.validateBaseEnvironment(workspaceId, environmentId, patch.baseEnvironmentId)
    }
    return this.environments.transaction(() => {
      if (patch.isDefault === true) this.clearDefaults(workspaceId, environmentId)
      return this.requireUpdated(this.environments.update(environmentId, patch), environmentId)
    })
  }

  /**
   * Make one environment the workspace default, and no other.
   *
   * A workspace has at most one default, so the flag is cleared on every sibling
   * in the same transaction that sets it here. The default is what a project run
   * preselects, what the Environments page badges, and what the workspace
   * repository records in the environment's file on the next sync. Setting the
   * default that is already set is a no-op write, so the call is idempotent.
   */
  async setDefault(workspaceId: string, environmentId: string): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGet(workspaceId, environmentId)
    return this.environments.transaction(() => {
      this.clearDefaults(workspaceId, environmentId)
      return this.requireUpdated(this.environments.update(environmentId, { isDefault: true }), environmentId)
    })
  }

  async delete(workspaceId: string, environmentId: string): Promise<void> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGet(workspaceId, environmentId)
    this.environments.transaction(() => {
      this.detachReferences(workspaceId, environmentId)
      this.environments.delete(environmentId)
    })
  }

  /**
   * Copy an environment, optionally into a different workspace.
   *
   * What does NOT come along:
   * - `isDefault`, always. A workspace's default is a single choice and a copy
   *   has no claim on it; a cross-workspace copy has even less.
   * - `baseEnvironmentId`, on a cross-workspace copy. A base must live in the
   *   same workspace (`validateBaseEnvironment`), so a link to the source's base
   *   would be unsaveable at the destination on the very next edit.
   * - secrets. See {@link EnvironmentService} note below.
   *
   * ponytail: secrets are not copied. The sealed bytes would open fine (the
   * sealed-box seed is machine-wide, not per scope), but re-attaching one scope's
   * ciphertext under another scope id is a security decision, not a convenience —
   * and across workspaces it silently widens who can run with that value. Callers
   * warn the user which environment-scoped secrets they must re-enter. Copy them
   * here only behind an explicit opt-in.
   */
  async duplicate(
    workspaceId: string,
    environmentId: string,
    targetWorkspaceId?: string,
    name?: string,
  ): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const destination = targetWorkspaceId ?? workspaceId
    await this.scopeResolver.assertWorkspaceVisible(destination)
    const source = this.mustGet(workspaceId, environmentId)

    const sameWorkspace = destination === workspaceId
    return this.environments.create({
      workspaceId: destination,
      name: name?.trim() || `${source.name} (copy)`,
      description: source.description,
      swaggerDocUrl: source.swaggerDocUrl,
      baseEnvironmentId: sameWorkspace ? source.baseEnvironmentId : null,
      variables: { ...source.variables },
      secrets: {},
      isDefault: false,
    })
  }

  /**
   * Move an environment into another workspace.
   *
   * A workspace is the scope an environment resolves in, so everything pointing
   * at this one from the workspace it leaves is cleared here rather than left for
   * the next save to trip over — the same trade `WorkflowService.moveToWorkspace`
   * makes. That is: workflows that selected it, sibling environments that extend
   * it, its own base environment, and its claim on being the workspace default.
   * Telling the user which of those they are about to lose is the caller's job;
   * this method does not refuse the move over them.
   *
   * Environment-scoped secrets DO come along — re-homed onto the destination
   * workspace. They are not a reference that can be re-picked: `workspace_id` is
   * the FK that ON DELETE CASCADE follows, so leaving them behind would destroy
   * them the day the source workspace is deleted.
   */
  async moveToWorkspace(
    workspaceId: string,
    environmentId: string,
    targetWorkspaceId: string,
  ): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    await this.scopeResolver.assertWorkspaceVisible(targetWorkspaceId)
    this.mustGet(workspaceId, environmentId)
    if (targetWorkspaceId === workspaceId) {
      throw new ValidationError("environment is already in this workspace")
    }

    return this.environments.transaction(() => {
      this.detachReferences(workspaceId, environmentId)
      this.environments.update(environmentId, { baseEnvironmentId: null, isDefault: false })
      this.environments.setWorkspace(environmentId, targetWorkspaceId)
      this.secrets?.reassignWorkspace("environment", environmentId, targetWorkspaceId)
      return this.requireUpdated(this.environments.getById(environmentId), environmentId)
    })
  }

  async setVariable(
    workspaceId: string,
    environmentId: string,
    name: string,
    value: JsonValue,
  ): Promise<Environment> {
    return this.applyVariable(workspaceId, environmentId, name, (id, variableName) =>
      this.environments.setVariable(id, variableName, value),
    )
  }

  async deleteVariable(workspaceId: string, environmentId: string, name: string): Promise<Environment> {
    return this.applyVariable(workspaceId, environmentId, name, (id, variableName) =>
      this.environments.deleteVariable(id, variableName),
    )
  }

  /**
   * The shared shape of the two variable writes: check the workspace, require the
   * environment, apply the write.
   */
  private async applyVariable(
    workspaceId: string,
    environmentId: string,
    name: string,
    write: (environmentId: string, name: string) => Environment | undefined,
  ): Promise<Environment> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    this.mustGet(workspaceId, environmentId)
    return this.requireUpdated(write(environmentId, name), environmentId)
  }

  /** A repository write that answers `Environment | undefined` becomes the row, or a 404. */
  private requireUpdated(updated: Environment | undefined, environmentId: string): Environment {
    if (updated === undefined) throw new NotFoundError(`environment ${environmentId} not found`)
    return updated
  }

  /**
   * Clear every reference to `environmentId` from within `workspaceId`.
   *
   * Both callers — delete and cross-workspace move — leave the same dangling
   * references behind, so the guard lives here once rather than in each. A
   * workflow whose `selectedEnvironmentId` names a gone environment fails at run
   * time with a resolution error the user cannot act on; a sibling environment
   * whose `baseEnvironmentId` does is rejected by `validateBaseEnvironment` on
   * its next ordinary edit.
   *
   * Must run inside the caller's transaction, and BEFORE the environment leaves
   * the workspace — it reads the source workspace's rows to find the referrers.
   */
  private detachReferences(workspaceId: string, environmentId: string): void {
    for (const workflow of this.workflows?.listByWorkspace(workspaceId, true).items ?? []) {
      if (workflow.selectedEnvironmentId !== environmentId) continue
      this.workflows?.update(workflow.workflowId, { selectedEnvironmentId: null })
    }

    // `baseEnvironmentId` lives in settings_json, so the filter runs in JS after
    // an indexed workspace_id fetch — fine at desktop scale (a workspace holds a
    // handful of environments).
    for (const sibling of this.environments.listByWorkspace(workspaceId).items) {
      if (sibling.environmentId === environmentId || sibling.baseEnvironmentId !== environmentId) continue
      this.environments.update(sibling.environmentId, { baseEnvironmentId: null })
    }
  }

  /**
   * Clear the default flag on every workspace-scoped environment of `workspaceId`
   * except `keepEnvironmentId`. Must run inside the caller's transaction. Only
   * workspace-scoped rows are touched, as the repository import does.
   */
  private clearDefaults(workspaceId: string, keepEnvironmentId?: string): void {
    for (const sibling of this.environments.listByWorkspace(workspaceId).items) {
      if (sibling.scopeType !== "workspace" || !sibling.isDefault || sibling.environmentId === keepEnvironmentId) continue
      this.environments.update(sibling.environmentId, { isDefault: false })
    }
  }

  private mustGet(workspaceId: string, environmentId: string): Environment {
    const environment = this.environments.getById(environmentId)
    if (environment?.workspaceId !== workspaceId) {
      throw new NotFoundError(`environment ${environmentId} not found`)
    }
    return environment
  }

  /**
   * Guards a `baseEnvironmentId` write: the base must exist in the same
   * workspace, an environment can't extend itself, and it can't extend an
   * environment that (directly or transitively) already extends it — a cycle
   * would make `resolveEffectiveVariables` depth-cap out instead of erroring
   * clearly at write time.
   */
  private validateBaseEnvironment(
    workspaceId: string,
    environmentId: string | undefined,
    baseEnvironmentId: string,
  ): void {
    if (environmentId !== undefined && baseEnvironmentId === environmentId) {
      throw new ValidationError("an environment cannot extend itself")
    }
    const base = this.environments.getById(baseEnvironmentId)
    if (base?.workspaceId !== workspaceId) {
      throw new ValidationError(`base environment ${baseEnvironmentId} not found in workspace`)
    }
    let current: Environment | undefined = base
    const seen = new Set<string>()
    let depth = 1
    while (current !== undefined && !seen.has(current.environmentId)) {
      if (current.environmentId === environmentId) {
        throw new ValidationError("base environment chain would create a cycle")
      }
      seen.add(current.environmentId)
      depth += 1
      if (depth > MAX_BASE_ENVIRONMENT_CHAIN_DEPTH) {
        throw new ValidationError(`base environment chain may hold at most ${MAX_BASE_ENVIRONMENT_CHAIN_DEPTH} environments`)
      }
      current = current.baseEnvironmentId ? this.environments.getById(current.baseEnvironmentId) : undefined
    }
  }
}
