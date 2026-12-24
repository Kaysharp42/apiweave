import type { Environment } from "@shared/types/Environment"
import type { JsonValue } from "@shared/types/JsonValue"
import type { Workflow } from "@shared/types/Workflow"
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings"
import type { WorkflowOrderItem } from "@shared/types/WorkflowOrderItem"
import { WorkflowEdgeSchema } from "@shared/zod-schemas/WorkflowEdgeSchema"
import { WorkflowNodeSchema } from "@shared/zod-schemas/WorkflowNodeSchema"
import { WorkflowOrderItemSchema } from "@shared/zod-schemas/WorkflowOrderItemSchema"
import type {
  CollectionRepository,
  EnvironmentRepository,
  WorkflowCreate,
  WorkflowRepository,
} from "../repositories"
import type { SecretMetadataStore } from "../secrets/scoped_secret_resolver"
import { NotFoundError, ValidationError } from "../ipc/errors"
import { callTargetClearedWarning, retargetCallWorkflows } from "./workspace_move"
import { importedWorkflowId } from "./import_identity"
import type { ScopeResolver } from "./scope_resolver"
import { exportWorkflow } from "./workspace_repo_format"
import { CanvasLayoutSchema } from "@shared/zod-schemas/CanvasLayoutSchema"
import { WorkflowBrowserSettingsSchema } from "@shared/zod-schemas/WorkflowBrowserSettingsSchema"
import type { CanvasLayout } from "@shared/types/CanvasLayout"
import {
  collectSecretRefs,
  sanitizeVariablesForExport,
  type SecretReference,
} from "./secret_utils"
import { asRecord } from "./withheld_credentials"
import { toPlain } from "@shared/workspace-repo/format"
import { isSecretKey } from "@shared/credentials/credentials"
import { assertNoSecretValues } from "@shared/workspace-repo/secret_storage"

/** Schema version for project bundles. Existing v2 files remain importable. */
export const SCHEMA_VERSION = "2.0"

/** A workflow as serialized into a v2 bundle — variables/config sanitized. */
export interface ExportedWorkflow {
  readonly workflowId: string
  readonly name: string
  readonly description: string
  readonly nodes: readonly JsonValue[]
  readonly edges: readonly JsonValue[]
  readonly variables: Record<string, JsonValue>
  readonly tags: readonly string[]
  readonly selectedEnvironmentId: string | null
  readonly browser?: WorkflowBrowserSettings | undefined
  readonly nodeTemplates?: readonly JsonValue[]
  /** Absent in a bundle exported before layouts were recorded. */
  readonly canvasLayout?: CanvasLayout | null
}

/** An environment as serialized into a v2 bundle — variables only, never secrets. */
export interface ExportedEnvironment {
  readonly environmentId: string
  readonly name: string
  readonly description: string | null
  readonly scopeType: string
  readonly scopeId: string
  readonly variables: Record<string, JsonValue>
  readonly swaggerDocUrl: string | null
}

/** A full v2 `.aweproject` bundle with additive project execution metadata. */
export interface ProjectBundle {
  readonly schemaVersion: string
  readonly type: "aweproject"
  readonly project: {
    readonly projectId: string
    readonly name: string
    readonly description: string
    readonly color: string
    readonly workflowOrder?: readonly WorkflowOrderItem[]
  }
  readonly workflows: readonly ExportedWorkflow[]
  readonly environments: readonly ExportedEnvironment[]
  readonly secretReferences: readonly SecretReference[]
  readonly metadata: {
    readonly exportedAt: string
    readonly schemaVersion: string
    readonly workflowCount: number
    readonly environmentCount: number
    readonly secretReferenceCount: number
  }
}

export interface ImportResult {
  readonly projectId: string
  readonly workflowCount: number
  readonly environmentCount: number
  readonly secretReferences: number
  readonly missingSecrets: readonly string[]
  readonly warnings: readonly string[]
}

export interface ProjectImportOptions {
  readonly targetProjectId?: string
  readonly projectName?: string
}

export interface DryRunResult {
  readonly valid: boolean
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
  readonly stats: {
    readonly schemaVersion: string
    readonly workflows: number
    readonly environments: number
    readonly secretReferences: number
    readonly missingSecrets: number
  }
}

/** An environment as a bundle carries it: variables only (secret-named ones withheld), never secrets. */
function exportEnvironment(environment: Environment, workspaceId: string): ExportedEnvironment {
  return {
    environmentId: environment.environmentId,
    name: environment.name,
    description: environment.description ?? null,
    scopeType: "workspace",
    scopeId: workspaceId,
    variables: sanitizeVariablesForExport(asRecord(toPlain(environment.variables))),
    swaggerDocUrl: environment.swaggerDocUrl ?? null,
  }
}

/**
 * Project (collection) export/import for the v2 `.aweproject` format. Secret
 * *references* only — ciphertext,
 * private keys, and plaintext NEVER enter a bundle (`assertNoSecretValues` fails
 * closed if a forbidden storage key ever reaches the export layer).
 *
 * `nowIso` is injected so exports are deterministic under test (tests seed a fixed
 * clock); default reads the wall clock.
 */
export class ProjectExportService {
  constructor(
    private readonly collections: CollectionRepository,
    private readonly workflows: WorkflowRepository,
    private readonly environments: EnvironmentRepository,
    private readonly scopeResolver: ScopeResolver,
    private readonly secretStore?: SecretMetadataStore,
    private readonly nowIso: () => string = () => new Date().toISOString(),
  ) {}

  async exportProject(workspaceId: string, projectId: string, includeEnvironments = true): Promise<ProjectBundle> {
    await this.scopeResolver.assertWorkspaceVisible(workspaceId)
    const project = this.collections.getById(projectId)
    if (project === undefined || project.workspaceId !== workspaceId) {
      throw new NotFoundError(`project ${projectId} not found`)
    }

    const workflows = this.workflows.listByCollection(workspaceId, projectId).items
    const secretReferences: SecretReference[] = []
    const seen = new Set<string>()

    const workflowsExport: ExportedWorkflow[] = workflows.map((workflow) => {
      collectSecretRefs(toPlain(workflow.variables), "workspace", workspaceId, secretReferences, seen)
      for (const node of workflow.nodes) {
        if (node.config !== undefined) collectSecretRefs(toPlain(node.config), "workspace", workspaceId, secretReferences, seen)
      }
      return exportWorkflow(workflow)
    })

    const environmentIds = new Set<string>()
    if (includeEnvironments) {
      for (const workflow of workflows) {
        if (workflow.selectedEnvironmentId) environmentIds.add(workflow.selectedEnvironmentId)
      }
    }

    const environmentsExport: ExportedEnvironment[] = []
    for (const environmentId of [...environmentIds].sort()) {
      const environment = this.environments.getById(environmentId)
      if (environment === undefined) continue
      const rawVars = asRecord(toPlain(environment.variables))
      for (const [key, value] of Object.entries(rawVars)) {
        if (isSecretKey(key) && typeof value === "string") {
          const dedupeKey = `${key} workspace ${workspaceId}`
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey)
            secretReferences.push({ name: key, scopeType: "workspace", scopeId: workspaceId })
          }
        }
      }
      environmentsExport.push(exportEnvironment(environment, workspaceId))
    }

    const bundle: ProjectBundle = {
      schemaVersion: SCHEMA_VERSION,
      type: "aweproject",
      project: {
        projectId: project.collectionId,
        name: project.name,
        description: project.description ?? "",
        color: project.color ?? "#3B82F6",
        workflowOrder: project.workflowOrder,
      },
      workflows: workflowsExport,
      environments: environmentsExport,
      secretReferences,
      metadata: {
        exportedAt: this.nowIso(),
        schemaVersion: SCHEMA_VERSION,
        workflowCount: workflowsExport.length,
        environmentCount: environmentsExport.length,
        secretReferenceCount: secretReferences.length,
      },
    }

    // Fail-closed: no secret-storage field may ever have reached the bundle.
    assertNoSecretValues(toPlain(bundle))
    return bundle
  }

  async importProject(
    targetWorkspaceId: string,
    bundle: ProjectBundle,
    options: ProjectImportOptions = {},
  ): Promise<ImportResult> {
    await this.scopeResolver.assertWorkspaceVisible(targetWorkspaceId)
    const errors = validateBundle(bundle)
    if (errors.length > 0) {
      throw new ValidationError(errors.join("; "))
    }

    const warnings: string[] = []
    const existingProject = options.targetProjectId === undefined
      ? undefined
      : this.collections.getById(options.targetProjectId)
    if (options.targetProjectId !== undefined
      && (existingProject === undefined || existingProject.workspaceId !== targetWorkspaceId)) {
      throw new NotFoundError(`project ${options.targetProjectId} not found`)
    }

    const secretReferences = bundle.secretReferences ?? []
    const missingSecrets: string[] = []
    for (const ref of secretReferences) {
      if (!ref.name) continue
      const exists = await this.secretExists(ref.name, targetWorkspaceId)
      if (!exists) {
        missingSecrets.push(ref.name)
        warnings.push(
          `Secret '${ref.name}' referenced in export does not exist in target workspace — it must be re-created manually`,
        )
      }
    }

    // fallow-ignore-next-line complexity -- the steps of one import transaction, each optional field one branch; CRAP is a coverage estimate.
    const imported = this.collections.transaction(() => {
      const project = existingProject ?? this.collections.create({
        workspaceId: targetWorkspaceId,
        name: options.projectName?.trim() || bundle.project.name || "Imported Project",
        description: bundle.project.description ?? null,
        color: bundle.project.color ?? null,
      })

      const envMapping = new Map<string, string>()
      for (const environment of bundle.environments ?? []) {
        const created = this.environments.create({
          workspaceId: targetWorkspaceId,
          name: environment.name ?? "Imported Environment",
          description: environment.description ?? null,
          swaggerDocUrl: environment.swaggerDocUrl ?? null,
          variables: environment.variables ?? {},
          secrets: {},
        })
        envMapping.set(environment.environmentId, created.environmentId)
      }

      const workflowMapping = new Map<string, string>()
      const createdWorkflows: Workflow[] = []
      for (const workflow of bundle.workflows ?? []) {
        const oldEnvId = workflow.selectedEnvironmentId
        const mappedEnvId = oldEnvId ? envMapping.get(oldEnvId) : undefined
        const importedId = importedWorkflowId(this.workflows, workflow.workflowId, workflow.name)
        const create: WorkflowCreate = {
          workspaceId: targetWorkspaceId,
          ...(importedId !== undefined ? { workflowId: importedId } : {}),
          name: workflow.name,
          description: workflow.description ?? null,
          nodes: workflow.nodes.map((node) => WorkflowNodeSchema.parse(node)),
          edges: workflow.edges.map((edge) => WorkflowEdgeSchema.parse(edge)),
          variables: workflow.variables ?? {},
          tags: [...(workflow.tags ?? [])],
          collectionId: project.collectionId,
          selectedEnvironmentId: mappedEnvId ?? null,
          ...(workflow.browser !== undefined ? { browser: workflow.browser } : {}),
          nodeTemplates: [...(workflow.nodeTemplates ?? [])],
          canvasLayout: workflow.canvasLayout ?? null,
        }
        const created = this.workflows.create(create)
        createdWorkflows.push(created)
        workflowMapping.set(workflow.workflowId, created.workflowId)
        if (oldEnvId && !mappedEnvId) {
          warnings.push(`Selected environment in workflow '${create.name}' could not be mapped`)
        }
      }

      // Second pass, once every imported id is known: a Call Workflow node
      // follows its target to the imported copy; a target outside the bundle
      // stays only if it exists in this workspace, and is cleared otherwise —
      // a dangling id would make the workflow unsaveable and fail the node.
      for (const created of createdWorkflows) {
        const nodes = retargetCallWorkflows(created.nodes, (targetWorkflowId, node) => {
          const mapped = workflowMapping.get(targetWorkflowId)
          if (mapped !== undefined) return mapped
          if (this.workflows.getByIdInWorkspace(targetWorkflowId, targetWorkspaceId)) return targetWorkflowId
          warnings.push(callTargetClearedWarning(node, created.name))
          return null
        })
        const changed = nodes.some((node, index) => node !== created.nodes[index])
        if (changed) this.workflows.update(created.workflowId, { nodes })
      }

      const importedOrder = buildImportedWorkflowOrder(bundle, workflowMapping)
      const workflowOrder = existingProject === undefined
        ? importedOrder
        : appendWorkflowOrder(existingProject.workflowOrder, importedOrder)
      const updatedProject = this.collections.update(project.collectionId, {
        workflowCount: this.workflows.countByCollection(targetWorkspaceId, project.collectionId),
        workflowOrder,
      }) ?? project

      return {
        projectId: updatedProject.collectionId,
        workflowCount: workflowMapping.size,
        environmentCount: envMapping.size,
      }
    })

    return {
      projectId: imported.projectId,
      workflowCount: imported.workflowCount,
      environmentCount: imported.environmentCount,
      secretReferences: secretReferences.length,
      missingSecrets,
      warnings,
    }
  }

  async dryRunImport(targetWorkspaceId: string, bundle: ProjectBundle): Promise<DryRunResult> {
    await this.scopeResolver.assertWorkspaceVisible(targetWorkspaceId)

    const errors: string[] = []
    const warnings: string[] = []
    try {
      errors.push(...validateBundle(bundle))
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
      return { valid: false, errors, warnings, stats: emptyStats(bundle) }
    }

    if (bundle.schemaVersion !== SCHEMA_VERSION) {
      warnings.push(
        `Bundle schema version '${bundle.schemaVersion ?? ""}' differs from expected '${SCHEMA_VERSION}' — some features may not import correctly`,
      )
    }

    const workflows = Array.isArray(bundle.workflows) ? bundle.workflows : []

    const secretReferences = bundle.secretReferences ?? []
    let missing = 0
    for (const ref of secretReferences) {
      if (!ref.name) continue
      if (!(await this.secretExists(ref.name, targetWorkspaceId))) {
        missing += 1
        warnings.push(`Secret '${ref.name}' not found in target workspace`)
      }
    }
    if (missing > 0) {
      warnings.push(
        `${missing} secret reference(s) missing in target workspace — they must be re-created manually after import`,
      )
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      stats: {
        schemaVersion: bundle.schemaVersion ?? "unknown",
        workflows: workflows.length,
        environments: (bundle.environments ?? []).length,
        secretReferences: secretReferences.length,
        missingSecrets: missing,
      },
    }
  }

  private async secretExists(name: string, workspaceId: string): Promise<boolean> {
    if (this.secretStore === undefined) return false
    const hit = await this.secretStore.getByScopeAndName("workspace", workspaceId, name)
    return hit != null
  }
}

function validateBundle(bundle: ProjectBundle): string[] {
  const errors: string[] = []
  if (typeof bundle !== "object" || bundle === null) {
    return ["Bundle must be a JSON object"]
  }
  if (bundle.type !== "aweproject") {
    errors.push("Invalid bundle: type must be 'aweproject'")
  }
  if (typeof bundle.schemaVersion !== "string" || bundle.schemaVersion.length === 0) {
    errors.push("Invalid bundle: missing 'schemaVersion'")
  }
  if (!isJsonRecord(bundle.project) || typeof bundle.project["name"] !== "string") {
    errors.push("Invalid bundle: missing project name")
  } else {
    if (bundle.project["description"] !== undefined && typeof bundle.project["description"] !== "string") {
      errors.push("Invalid bundle: project description must be a string")
    }
    if (bundle.project["color"] !== undefined && typeof bundle.project["color"] !== "string") {
      errors.push("Invalid bundle: project color must be a string")
    }
  }
  const workflowIds = new Set<string>()
  if (!Array.isArray(bundle.workflows)) {
    errors.push("Invalid bundle: missing 'workflows' array")
  } else {
    bundle.workflows.forEach((workflow, workflowIndex) => validateWorkflowEntry(workflow, workflowIndex, workflowIds, errors))
  }
  if (isJsonRecord(bundle.project) && bundle.project["workflowOrder"] !== undefined) {
    if (!Array.isArray(bundle.project["workflowOrder"])) {
      errors.push("Invalid bundle: project workflowOrder must be an array")
    } else {
      bundle.project["workflowOrder"].forEach((item, index) => {
        const parsed = WorkflowOrderItemSchema.safeParse(item)
        if (!parsed.success) {
          errors.push(`Project workflow order ${index}: ${formatValidationIssue(parsed.error.issues[0])}`)
        } else if (!workflowIds.has(parsed.data.workflowId)) {
          errors.push(`Project workflow order item ${index} references a missing workflow`)
        }
      })
    }
  }
  if (!Array.isArray(bundle.environments)) {
    errors.push("Invalid bundle: missing 'environments' array")
  } else {
    const environmentIds = new Set<string>()
    bundle.environments.forEach((environment, index) => {
      if (!isJsonRecord(environment)) {
        errors.push(`Environment at index ${index} must be an object`)
        return
      }
      if (typeof environment["environmentId"] !== "string" || environment["environmentId"].length === 0) {
        errors.push(`Environment at index ${index} missing 'environmentId'`)
      } else if (environmentIds.has(environment["environmentId"])) {
        errors.push(`Duplicate environment ID: ${environment["environmentId"]}`)
      } else {
        environmentIds.add(environment["environmentId"])
      }
      if (typeof environment["name"] !== "string" || environment["name"].length === 0) {
        errors.push(`Environment at index ${index} missing 'name'`)
      }
      if (!isJsonRecord(environment["variables"])) {
        errors.push(`Environment at index ${index} missing 'variables' object`)
      }
    })
  }
  if (!Array.isArray(bundle.secretReferences)) {
    errors.push("Invalid bundle: missing 'secretReferences' array")
  } else {
    bundle.secretReferences.forEach((reference, index) => {
      if (!isJsonRecord(reference)
        || typeof reference["name"] !== "string"
        || typeof reference["scopeType"] !== "string"
        || typeof reference["scopeId"] !== "string") {
        errors.push(`Secret reference at index ${index} is invalid`)
      }
    })
  }
  assertNoSecretValues(toPlain(bundle))
  return errors
}

/** One workflow of a bundle. A readable id is added to `workflowIds`, which the project order refers to. */
function validateWorkflowEntry(workflow: unknown, workflowIndex: number, workflowIds: Set<string>, errors: string[]): void {
  if (!isJsonRecord(workflow)) {
    errors.push(`Workflow at index ${workflowIndex} must be an object`)
    return
  }
  validateWorkflowId(workflow, workflowIndex, workflowIds, errors)
  validateWorkflowDetails(workflow, workflowIndex, errors)
  validateWorkflowSettings(workflow, workflowIndex, errors)
  if (!Array.isArray(workflow["nodes"])) {
    errors.push(`Workflow at index ${workflowIndex} missing 'nodes' array`)
    return
  }
  const nodeIds = validateWorkflowNodes(workflow["nodes"], workflowIndex, errors)
  if (!Array.isArray(workflow["edges"])) {
    errors.push(`Workflow at index ${workflowIndex} missing 'edges' array`)
    return
  }
  validateWorkflowEdges(workflow["edges"], nodeIds, workflowIndex, errors)
}

function validateWorkflowId(workflow: Record<string, JsonValue>, workflowIndex: number, workflowIds: Set<string>, errors: string[]): void {
  if (typeof workflow["workflowId"] !== "string" || workflow["workflowId"].length === 0) {
    errors.push(`Workflow at index ${workflowIndex} missing 'workflowId'`)
  } else if (workflowIds.has(workflow["workflowId"])) {
    const name = typeof workflow["name"] === "string" && workflow["name"].length > 0 ? ` '${workflow["name"]}'` : ""
    errors.push(`Workflow${name} at index ${workflowIndex} repeats an earlier workflow's id`)
  } else {
    workflowIds.add(workflow["workflowId"])
  }
}

function validateWorkflowDetails(workflow: Record<string, JsonValue>, workflowIndex: number, errors: string[]): void {
  if (typeof workflow["name"] !== "string" || workflow["name"].length === 0) {
    errors.push(`Workflow at index ${workflowIndex} missing 'name'`)
  }
  if (workflow["description"] !== undefined && typeof workflow["description"] !== "string") {
    errors.push(`Workflow at index ${workflowIndex} has an invalid description`)
  }
  if (!isJsonRecord(workflow["variables"])) {
    errors.push(`Workflow at index ${workflowIndex} missing 'variables' object`)
  }
  if (!Array.isArray(workflow["tags"]) || !workflow["tags"].every((tag) => typeof tag === "string")) {
    errors.push(`Workflow at index ${workflowIndex} missing 'tags' array`)
  }
}

function validateWorkflowSettings(workflow: Record<string, JsonValue>, workflowIndex: number, errors: string[]): void {
  if (workflow["selectedEnvironmentId"] !== null && typeof workflow["selectedEnvironmentId"] !== "string") {
    errors.push(`Workflow at index ${workflowIndex} has an invalid selectedEnvironmentId`)
  }
  if (workflow["nodeTemplates"] !== undefined && !Array.isArray(workflow["nodeTemplates"])) {
    errors.push(`Workflow at index ${workflowIndex} has an invalid 'nodeTemplates' array`)
  }
  if (workflow["browser"] !== undefined && !WorkflowBrowserSettingsSchema.safeParse(workflow["browser"]).success) {
    errors.push(`Workflow at index ${workflowIndex} has invalid browser settings`)
  }
  if (!CanvasLayoutSchema.nullable().optional().safeParse(workflow["canvasLayout"]).success) {
    errors.push(`Workflow at index ${workflowIndex} has an invalid canvasLayout`)
  }
}

/** Returns the readable node ids, which the edges must name. */
function validateWorkflowNodes(nodes: readonly JsonValue[], workflowIndex: number, errors: string[]): Set<string> {
  const nodeIds = new Set<string>()
  nodes.forEach((node, nodeIndex) => {
    if (!isJsonRecord(node) || typeof node["nodeId"] !== "string" || node["nodeId"].length === 0) {
      errors.push(`Workflow ${workflowIndex}, node at index ${nodeIndex} missing 'nodeId'`)
      return
    }
    const parsed = WorkflowNodeSchema.safeParse(node)
    if (!parsed.success) {
      errors.push(`Workflow ${workflowIndex}, node ${nodeIndex}: ${formatValidationIssue(parsed.error.issues[0])}`)
      return
    }
    if (nodeIds.has(parsed.data.nodeId)) {
      errors.push(`Workflow ${workflowIndex}, duplicate node ID: ${parsed.data.nodeId}`)
    }
    nodeIds.add(parsed.data.nodeId)
  })
  return nodeIds
}

function validateWorkflowEdges(edges: readonly JsonValue[], nodeIds: ReadonlySet<string>, workflowIndex: number, errors: string[]): void {
  const edgeIds = new Set<string>()
  edges.forEach((edge, edgeIndex) => {
    const parsed = WorkflowEdgeSchema.safeParse(edge)
    if (!parsed.success) {
      errors.push(`Workflow ${workflowIndex}, edge ${edgeIndex}: ${formatValidationIssue(parsed.error.issues[0])}`)
      return
    }
    if (edgeIds.has(parsed.data.edgeId)) {
      errors.push(`Workflow ${workflowIndex}, duplicate edge ID: ${parsed.data.edgeId}`)
    }
    edgeIds.add(parsed.data.edgeId)
    if (!nodeIds.has(parsed.data.source) || !nodeIds.has(parsed.data.target)) {
      errors.push(`Workflow ${workflowIndex}, edge '${parsed.data.edgeId}' references a missing node`)
    }
  })
}

function emptyStats(bundle: ProjectBundle): DryRunResult["stats"] {
  return {
    schemaVersion: bundle?.schemaVersion ?? "unknown",
    workflows: 0,
    environments: 0,
    secretReferences: 0,
    missingSecrets: 0,
  }
}

function buildImportedWorkflowOrder(
  bundle: ProjectBundle,
  workflowMapping: ReadonlyMap<string, string>,
): WorkflowOrderItem[] {
  const sourceOrder = new Map((bundle.project.workflowOrder ?? []).map((item) => [item.workflowId, item]))
  return bundle.workflows
    .map((workflow, index) => ({ workflow, index, item: sourceOrder.get(workflow.workflowId) }))
    .sort((left, right) => (left.item?.order ?? left.index) - (right.item?.order ?? right.index))
    .map(({ workflow, item }, order) => ({
      workflowId: workflowMapping.get(workflow.workflowId)!,
      order,
      enabled: item?.enabled ?? true,
      continueOnFail: item?.continueOnFail ?? true,
    }))
}

function appendWorkflowOrder(
  existing: readonly WorkflowOrderItem[],
  imported: readonly WorkflowOrderItem[],
): WorkflowOrderItem[] {
  return [
    ...existing.map((item, order) => ({ ...item, order })),
    ...imported.map((item, index) => ({ ...item, order: existing.length + index })),
  ]
}

function formatValidationIssue(issue: { readonly path: readonly PropertyKey[]; readonly message: string } | undefined): string {
  if (issue === undefined) return "invalid value"
  const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""
  return `${path}${issue.message}`
}

function isJsonRecord(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
