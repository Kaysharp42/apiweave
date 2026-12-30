import { z } from "zod"
import { CanvasLayoutSchema } from "@shared/zod-schemas/CanvasLayoutSchema"
import {
  CollectionSchema,
  JsonValueSchema,
  PostmanImportPreviewSchema,
  PostmanImportResultSchema,
  ProjectRunSchema,
  RunFilmSchema,
  WorkflowBrowserSettingsSchema,
  WorkflowSchema,
  WorkflowOrderItemSchema,
} from "@shared/zod-schemas"
import type { IpcRouter } from "../router"
import type { ProjectBundle } from "../../services/project_export_service"
import type { ProjectRunService } from "../../services/project_run_service"
import { convertPostmanCollection } from "../../services/postman_import"
import { NotFoundError, ValidationError } from "../errors"
import { buildReport } from "../../runner/reporters"
import type { HandlerDeps } from "./common"
import { ifFound, listResult } from "./common"

const ws = z.string().min(1)

const createInput = z
  .object({
    workspaceId: ws,
    name: z.string().min(1),
    description: z.string().nullable().optional(),
    color: z.string().nullable().optional(),
    workflowOrder: z.array(WorkflowOrderItemSchema).optional(),
  })
  .strict()

const updateInput = z
  .object({
    workspaceId: ws,
    collectionId: z.string().min(1),
    name: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    color: z.string().nullable().optional(),
    workflowCount: z.number().int().nonnegative().optional(),
    workflowOrder: z.array(WorkflowOrderItemSchema).optional(),
  })
  .strict()

const idInput = z.object({ workspaceId: ws, collectionId: z.string().min(1) }).strict()
const membershipInput = z
  .object({ workspaceId: ws, collectionId: z.string().min(1), workflowId: z.string().min(1) })
  .strict()

const SecretReferenceSchema = z.object({ name: z.string(), scopeType: z.string(), scopeId: z.string() }).strict()

const ExportedWorkflowSchema = z
  .object({
    workflowId: z.string(),
    name: z.string(),
    description: z.string(),
    nodes: z.array(JsonValueSchema),
    edges: z.array(JsonValueSchema),
    variables: z.record(z.string(), JsonValueSchema),
    tags: z.array(z.string()),
    selectedEnvironmentId: z.string().nullable(),
    browser: WorkflowBrowserSettingsSchema.optional(),
    nodeTemplates: z.array(JsonValueSchema).optional(),
    canvasLayout: CanvasLayoutSchema.nullable().optional(),
  })
  .strict()

const ExportedEnvironmentSchema = z
  .object({
    environmentId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    scopeType: z.string(),
    scopeId: z.string(),
    variables: z.record(z.string(), JsonValueSchema),
    swaggerDocUrl: z.string().nullable(),
  })
  .strict()

/** Output shape mirror of {@link ProjectBundle} — defense-in-depth on the v2 export. */
const ProjectBundleSchema = z
  .object({
    schemaVersion: z.string(),
    type: z.literal("aweproject"),
    project: z
      .object({
        projectId: z.string(),
        name: z.string(),
        description: z.string(),
        color: z.string(),
        workflowOrder: z.array(WorkflowOrderItemSchema).optional(),
      })
      .strict(),
    workflows: z.array(ExportedWorkflowSchema),
    environments: z.array(ExportedEnvironmentSchema),
    secretReferences: z.array(SecretReferenceSchema),
    metadata: z
      .object({
        exportedAt: z.string(),
        schemaVersion: z.string(),
        workflowCount: z.number(),
        environmentCount: z.number(),
        secretReferenceCount: z.number(),
      })
      .strict(),
  })
  .strict()

const ImportResultSchema = z
  .object({
    projectId: z.string(),
    workflowCount: z.number(),
    environmentCount: z.number(),
    secretReferences: z.number(),
    missingSecrets: z.array(z.string()),
    warnings: z.array(z.string()),
  })
  .strict()

const DryRunResultSchema = z
  .object({
    valid: z.boolean(),
    errors: z.array(z.string()),
    warnings: z.array(z.string()),
    stats: z
      .object({
        schemaVersion: z.string(),
        workflows: z.number(),
        environments: z.number(),
        secretReferences: z.number(),
        missingSecrets: z.number(),
      })
      .strict(),
  })
  .strict()

/**
 * Lenient input for an untrusted bundle read from a user's file. Rejects non-objects
 * at the boundary; deep validation (structure, fail-closed no-secret guard, schema
 * drift) is the service's job, so schemaVersion stays a plain string — a stale-version
 * bundle must reach `dryRunImport` to be *reported*, not rejected here.
 */
const BundleInputSchema = z
  .object({
    schemaVersion: z.string().optional(),
    type: z.string().optional(),
    project: z.unknown().optional(),
    workflows: z.array(z.unknown()).optional(),
    environments: z.array(z.unknown()).optional(),
    secretReferences: z.array(z.unknown()).optional(),
    metadata: z.unknown().optional(),
  })
  .passthrough()

const projectRunIdInput = z.object({ workspaceId: ws, projectRunId: z.string().min(1) }).strict()

export function registerProjectHandlers(router: IpcRouter, deps: HandlerDeps): void {
  const { collections, projects } = deps
  const projectRuns = (): ProjectRunService => {
    if (deps.projectRuns === undefined) throw new NotFoundError("Project runs are not available in this process")
    return deps.projectRuns
  }

  router.register("projects", "create", {
    input: createInput,
    output: CollectionSchema,
    handle: ({ workspaceId, ...input }) => collections.create(workspaceId, input),
  })

  router.register("projects", "get", {
    input: idInput,
    output: CollectionSchema,
    handle: (i) => collections.get(i.workspaceId, i.collectionId),
  })

  router.register("projects", "list", {
    input: z.object({ workspaceId: ws }).strict(),
    output: listResult(CollectionSchema),
    handle: (i) => collections.list(i.workspaceId),
  })

  router.register("projects", "update", {
    input: updateInput,
    output: CollectionSchema,
    handle: ({ workspaceId, collectionId, ...patch }) =>
      collections.update(workspaceId, collectionId, patch),
  })

  const collectionIds = z.array(z.string().min(1))
  router.register("projects", "reorder", {
    input: z
      .object({
        workspaceId: ws,
        collectionIds: collectionIds.min(1).describe("Projects in the order to list them. Projects left out follow in their present order."),
      })
      .strict(),
    output: z.object({ collectionIds }).strict(),
    handle: async (i) => {
      const listed = (await collections.list(i.workspaceId)).items.map((project) => project.collectionId)
      return { collectionIds: await deps.workspaces.reorder(i.workspaceId, "projectOrder", i.collectionIds, listed) }
    },
  })

  router.register("projects", "reorderWorkflows", {
    input: idInput
      .extend({
        workflows: z
          .array(
            z
              .object({
                workflowId: z.string().min(1),
                enabled: z.boolean().optional().describe("false skips the workflow in a project run."),
                continueOnFail: z.boolean().optional().describe("false stops the project run when this workflow fails."),
              })
              .strict(),
          )
          .min(1)
          .describe("Workflows of this project in the order to run them. Members left out follow in their present order; a setting left out is kept."),
      })
      .strict(),
    output: CollectionSchema,
    handle: (i) => collections.reorderWorkflows(i.workspaceId, i.collectionId, i.workflows),
  })

  router.register("projects", "delete", {
    input: idInput,
    output: z.null(),
    handle: async (i) => {
      await collections.delete(i.workspaceId, i.collectionId)
      return null
    },
  })

  router.register("projects", "moveToWorkspace", {
    input: z
      .object({ workspaceId: ws, collectionId: z.string().min(1), targetWorkspaceId: ws })
      .strict(),
    output: CollectionSchema,
    handle: (i) => collections.moveToWorkspace(i.workspaceId, i.collectionId, i.targetWorkspaceId),
  })

  router.register("projects", "addWorkflow", {
    input: membershipInput,
    output: WorkflowSchema,
    handle: (i) => collections.addWorkflow(i.workspaceId, i.collectionId, i.workflowId),
  })

  router.register("projects", "listWorkflows", {
    input: idInput,
    output: z.array(WorkflowSchema),
    handle: (i) => collections.listWorkflows(i.workspaceId, i.collectionId),
  })

  // --- Project runs: the enabled workflows, in order, against one environment ---

  router.register("projects", "run", {
    input: z
      .object({
        workspaceId: ws,
        projectId: z.string().min(1),
        environmentId: z.string().min(1).nullable().describe("Every workflow runs against this environment; null runs them with none."),
      })
      .strict(),
    output: ProjectRunSchema,
    handle: (i, context) => projectRuns().start(i.workspaceId, i.projectId, i.environmentId, context?.agent),
  })

  router.register("projects", "getRun", {
    input: projectRunIdInput,
    output: ProjectRunSchema,
    handle: (i) => projectRuns().get(i.workspaceId, i.projectRunId),
  })

  router.register("projects", "listRuns", {
    input: z.object({ workspaceId: ws, projectId: z.string().min(1) }).strict(),
    output: listResult(ProjectRunSchema),
    handle: (i) => projectRuns().list(i.workspaceId, i.projectId),
  })

  // Renderer only (not on the MCP whitelist): the whole report as one string,
  // which the renderer saves where the user picks.
  router.register("projects", "runReport", {
    input: projectRunIdInput.extend({ format: z.enum(["junit", "html"]) }).strict(),
    output: z.string(),
    handle: async ({ workspaceId, projectRunId, format }) => {
      const projectRun = await projectRuns().get(workspaceId, projectRunId)
      const project = await collections.get(workspaceId, projectRun.projectId)
      const runIds = projectRun.items.flatMap((item) => (item.runId === null ? [] : [item.runId]))
      const workflowIds = [...new Set(projectRun.items.map((item) => item.workflowId))]
      const [runs, workflows] = await Promise.all([
        Promise.all(runIds.map((runId) => ifFound(deps.runs.get(workspaceId, runId)))),
        Promise.all(workflowIds.map((workflowId) => ifFound(deps.workflows.get(workspaceId, workflowId)))),
      ])
      return buildReport(format, {
        kind: "project",
        projectName: project.name,
        projectRun,
        runs: runs.filter((run) => run !== null),
        workflows: workflows.filter((workflow) => workflow !== null),
      })
    },
  })

  // What Watch plays on the project page. Renderer only, like `runs.film`.
  router.register("projects", "runFilm", {
    input: projectRunIdInput,
    output: RunFilmSchema,
    handle: (i) => {
      if (deps.runFilm === undefined) throw new NotFoundError("Run videos are unavailable")
      return deps.runFilm.getProject(i.workspaceId, i.projectRunId)
    },
  })

  router.register("projects", "cancelRun", {
    input: projectRunIdInput,
    output: ProjectRunSchema,
    handle: (i) => projectRuns().cancel(i.workspaceId, i.projectRunId),
  })

  router.register("projects", "export", {
    input: z.object({
      workspaceId: ws,
      projectId: z.string().min(1),
      includeEnvironments: z.boolean().optional(),
    }).strict(),
    output: ProjectBundleSchema,
    handle: (i) => projects.exportProject(i.workspaceId, i.projectId, i.includeEnvironments ?? true),
  })

  router.register("projects", "import", {
    input: z.object({
      workspaceId: ws,
      bundle: BundleInputSchema,
      targetProjectId: z.string().min(1).optional(),
      projectName: z.string().optional(),
    }).strict(),
    output: ImportResultSchema,
    // ponytail: service re-validates fail-closed, so the cast past the lenient input is safe.
    handle: (i) => projects.importProject(i.workspaceId, i.bundle as unknown as ProjectBundle, {
      ...(i.targetProjectId !== undefined ? { targetProjectId: i.targetProjectId } : {}),
      ...(i.projectName !== undefined ? { projectName: i.projectName } : {}),
    }),
  })

  router.register("projects", "dryRun", {
    input: z.object({ workspaceId: ws, bundle: BundleInputSchema }).strict(),
    output: DryRunResultSchema,
    handle: (i) => projects.dryRunImport(i.workspaceId, i.bundle as unknown as ProjectBundle),
  })

  // A Postman Collection v2.1 (and optionally a Postman environment) into a new
  // or an existing project. The converter builds an ordinary project bundle, so validation,
  // the single transaction and the missing-secret check are the bundle import's.
  const postmanInput = z.object({
    workspaceId: ws,
    collection: z.record(z.string(), z.unknown()),
    environment: z.record(z.string(), z.unknown()).optional(),
    mode: z.enum(["folder", "request"]).optional(),
    projectName: z.string().optional(),
    keep: z.array(z.string()).optional(),
  }).strict()
  // A run reads an environment's secrets before the workspace's, and any environment can be chosen for it.
  const secretNames = async (workspaceId: string): Promise<Set<string>> => {
    const { items } = await deps.environments.list(workspaceId)
    const scopes = await Promise.all([
      deps.secrets.list(workspaceId, "workspace", workspaceId),
      ...items.map(({ environmentId }) => deps.secrets.list(workspaceId, "environment", environmentId)),
    ])
    return new Set(scopes.flat().map((secret) => secret.name))
  }
  const convertPostman = async (i: z.infer<typeof postmanInput>) =>
    convertPostmanCollection(i.collection, {
      workspaceId: i.workspaceId,
      mode: i.mode,
      environment: i.environment,
      layout: deps.imports.defaultLayout(),
      keep: i.keep,
      ownSecrets: await secretNames(i.workspaceId),
    })

  router.register("projects", "previewPostman", {
    input: postmanInput,
    output: PostmanImportPreviewSchema,
    handle: async (i) => {
      const { bundle, preview } = await convertPostman(i)
      // Authorizes the import and proves the bundle valid before the user commits to it.
      const check = await projects.dryRunImport(i.workspaceId, bundle)
      if (!check.valid) throw new ValidationError(check.errors.join("; "))
      return { ...preview, projectName: i.projectName?.trim() || preview.projectName }
    },
  })

  // With `targetProjectId` the converted workflows and environment join that
  // project instead of a new one, by the `.aweproject` existing-project rule.
  router.register("projects", "importPostman", {
    input: postmanInput.extend({ targetProjectId: z.string().min(1).optional() }).strict(),
    output: PostmanImportResultSchema,
    handle: async (i) => {
      const { bundle, preview } = await convertPostman(i)
      const result = await projects.importProject(i.workspaceId, bundle, {
        ...(i.targetProjectId !== undefined ? { targetProjectId: i.targetProjectId } : {}),
        ...(i.projectName?.trim() ? { projectName: i.projectName } : {}),
      })
      return {
        projectId: result.projectId,
        workflowCount: result.workflowCount,
        environmentCount: result.environmentCount,
        requiredSecrets: preview.requiredSecrets,
        missingSecrets: [...result.missingSecrets],
        // The required-secret list already names every secret; skip the bundle import's per-secret repeat.
        warnings: [...preview.warnings, ...result.warnings.filter((warning) => !warning.startsWith("Secret '"))],
      }
    },
  })
}
