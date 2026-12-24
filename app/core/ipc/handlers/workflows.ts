import { z } from "zod"
import {
  WorkflowSchema,
  WorkflowListItemSchema,
  WorkflowNodeSchema,
  WorkflowEdgeSchema,
  JsonValueSchema,
  WorkflowDiagnosisSchema,
  WorkflowDebugContextSchema,
  RevisionSchema,
  PositionSchema,
  WorkflowSearchPageSchema,
  WorkflowGetViewSchema,
  NodeSearchPageSchema,
  WorkflowRevisionSchema,
  WorkflowRevisionSummarySchema,
  WorkflowNodeTypeSchema,
  WorkflowBrowserSettingsSchema,
} from "@shared/zod-schemas"
import type { WorkflowSummaryFilters } from "../../repositories/WorkflowRepository"
import {
  NODE_DETAIL_MAX_LIMIT,
  NODE_SEARCH_MAX_LIMIT,
  NODE_SEARCH_DEFAULT_LIMIT,
  WORKFLOW_OUTLINE_DEFAULT_LIMIT,
  WORKFLOW_OUTLINE_MAX_LIMIT,
  WORKFLOW_SEARCH_DEFAULT_LIMIT,
  WORKFLOW_SEARCH_MAX_LIMIT,
  DEBUG_CONTEXT_MAX_ERROR_BYTES,
  DEBUG_CONTEXT_MAX_ISSUE_LIMIT,
} from "../../services/read_budgets"
import { ValidationError } from "../errors"
import { canonicalizeNodeConfig } from "../../repositories/helpers"
import { DebugContextService } from "../../services/debug_context"
import { REFERENCE_FILTER_RE } from "../../services/node_facts"
import { CanvasLayoutSchema } from "@shared/zod-schemas/CanvasLayoutSchema"
import { GroupNodeDataSchema } from "@shared/zod-schemas/GroupNodeDataSchema"
import { McpLayoutReportSchema } from "@shared/zod-schemas/McpLayoutReportSchema"
import type { IpcRouter } from "../router"
import type { HandlerDeps } from "./common"
import { listResult, writeSource } from "./common"

const ws = z.string().min(1)

const BROWSER_SETTINGS_DESCRIPTION =
  'Language and time zone browser steps present to pages, e.g. {"locale":"fr-FR","timezoneId":"Europe/Paris"}. Replaces the stored settings; {} clears them. Set by a recording; change it only with the checks it was recorded with.'

const browserSettingsInput = WorkflowBrowserSettingsSchema.pick({ locale: true, timezoneId: true })
  .strict()
  .describe(BROWSER_SETTINGS_DESCRIPTION)

// The repo canonicalises legacy KV shapes (string/Record) to KeyValuePair[],
// but only AFTER router.dispatch validates against the strict schema — so a
// workflow with legacy headers fails validation before that runs. Lift here,
// on the raw request, so create/update accept the same forms the repo does.
const canonicalNodes = z.preprocess(
  (value) => (Array.isArray(value) ? value.map((node) => canonicalizeNodeConfig(node)) : value),
  z.array(WorkflowNodeSchema),
)

const partialNodePatch = z
  .object({
    nodeId: z.string().min(1),
    type: WorkflowNodeTypeSchema.optional(),
    label: z.string().nullable().optional(),
    position: PositionSchema.partial().optional(),
    parentId: z.string().min(1).nullable().optional().describe("Group frame this node sits inside; null takes it out of its frame."),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

// Upserts are parsed as patches only, never as whole nodes: `WorkflowNodeSchema`
// fills defaults (`position` {0,0} among them), and a complete node sent for an
// existing id would then overwrite the stored values the merge is meant to
// keep. The service validates every new and merged node against the real
// schema, under the caller's `upsertNodes` index.
const patchNodes = z.preprocess(
  (value) => (Array.isArray(value) ? value.map((node) => canonicalizeNodeConfig(node)) : value),
  z.array(partialNodePatch),
)

/** Fields a client may set on create/update — server-managed columns (id/rev/timestamps) excluded. */
const mutableFields = {
  name: z.string().min(1).describe("Display name of the workflow."),
  description: z.string().nullable().optional(),
  nodes: canonicalNodes
    .optional()
    .describe("The complete node list. This REPLACES the stored nodes — send every node, not just changed ones. Use workflows.patch to change a subset."),
  edges: z
    .array(WorkflowEdgeSchema)
    .optional()
    .describe("The complete edge list, replacing the stored edges. Edges define execution order; a node with no inbound edge from start never runs."),
  variables: z
    .record(z.string(), JsonValueSchema)
    .optional()
    .describe('Workflow variables as a name-to-value map, read anywhere as "{{variables.NAME}}". Seed a variable here when it has a starting value; a variable produced by an HTTP node\'s extractor does not need an entry. Replaces the stored map.'),
  tags: z.array(z.string()).optional(),
  collectionId: z.string().nullable().optional().describe("Project this workflow belongs to, or null for none."),
  selectedEnvironmentId: z
    .string()
    .nullable()
    .optional()
    .describe('Environment supplying "{{env.NAME}}" values for runs of this workflow, or null for none.'),
  browser: browserSettingsInput.optional(),
  nodeTemplates: z.array(JsonValueSchema).optional(),
  canvasLayout: CanvasLayoutSchema.nullable().optional().describe("How the canvas is arranged; null when it never was."),
}

const createInput = z.object({ workspaceId: ws, ...mutableFields }).strict()
const updateInput = z
  .object({
    workspaceId: ws,
    workflowId: z.string().min(1),
    expectedRevision: RevisionSchema.optional().describe(
      "The `rev` this update was computed against. When set, the write is rejected with a conflict if the workflow changed meanwhile. Omit to apply unconditionally.",
    ),
    ...mutableFields,
  })
  .partial({ name: true })
  .strict()

/**
 * A subset change, so fixing two fields does not mean re-sending the whole
 * graph. Every list is optional; sending none is a no-op that still reports the
 * current workflow.
 */
const patchInput = z
  .object({
    workspaceId: ws,
    workflowId: z.string().min(1),
    expectedRevision: RevisionSchema.optional().describe(
      "The `rev` this patch was computed against. When set, the write is rejected with a conflict if the workflow changed meanwhile. Omit to apply unconditionally.",
    ),
    name: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    tags: z.array(z.string()).optional().describe("Replaces the stored tag list."),
    browser: browserSettingsInput.optional(),
    upsertNodes: patchNodes
      .optional()
      .describe("Nodes to add or patch, matched by nodeId. Existing nodes merge recursively: omitted config fields stay as stored, and a position is ignored (use repositionNodes). A merge cannot remove keys — to replace an existing node's config (e.g. a browser step's locator kind or action), name its nodeId in removeNodeIds and upsert the complete node in the same call; its edges are kept. A new node must include its type and complete schema-valid config."),
    removeNodeIds: z
      .array(z.string().min(1))
      .optional()
      .describe("nodeIds to delete. Edges attached to a deleted node are dropped with it — unless the same id is upserted in this patch, which replaces the node and keeps its edges."),
    upsertEdges: z
      .array(WorkflowEdgeSchema)
      .optional()
      .describe("Edges to add or replace, matched by edgeId: a new connection needs a new edgeId, and reusing one replaces that edge, including its source and target. Use this to fix a sourceHandle without resending the graph. Two edges joining the same nodes through the same handles are rejected (sourceHandle or targetHandle must differ)."),
    removeEdgeIds: z.array(z.string().min(1)).optional().describe("edgeIds to delete."),
    setVariables: z
      .record(z.string(), JsonValueSchema)
      .optional()
      .describe("Workflow variables to add or overwrite. Merges into the stored map; unnamed variables are untouched."),
    unsetVariables: z.array(z.string().min(1)).optional().describe("Workflow variable names to delete."),
    repositionNodes: z
      .record(z.string().min(1), PositionSchema)
      .optional()
      .describe(
        "Move existing nodes without resending them: a nodeId-to-position map applied after upserts/removals, to whichever named ids still exist. Position-only — unlike upsertNodes, a node moved only here is NOT counted in touchedNodeIds.",
      ),
  })
  .strict()

const idInput = z.object({ workspaceId: ws, workflowId: z.string().min(1) }).strict()
const getInput = idInput.extend({
  nodeIds: z.array(z.string().min(1)).min(1).max(NODE_DETAIL_MAX_LIMIT).optional().describe("Nodes view: return full configs for these nodes plus incident edges and boundary-node identities. Implies view nodes."),
  view: z.enum(["full", "outline", "nodes"]).optional().describe("outline (default over MCP) returns bounded node ids/types/labels plus edge structure without positions or configs. nodes returns full configs for nodeIds plus incident edges. full returns the whole stored graph and is refused over MCP above 64 KiB. Partial views are marked partial:true and are never complete graphs."),
  nodeLimit: z.number().int().min(1).max(WORKFLOW_OUTLINE_MAX_LIMIT).optional().describe("Outline view: how many node summaries per page (default 100). Further pages arrive via nextNodeCursor."),
  nodeCursor: z.string().min(1).optional().describe("Outline view: continue a paged outline. Bound to the workflow revision; a stale cursor is rejected."),
}).strict().superRefine((value, context) => {
  if (value.view === "full" && value.nodeIds !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["nodeIds"], message: "nodeIds selects the nodes view; full returns the whole graph. Use view \"nodes\" for selected configs." })
  }
  if (value.view === "nodes" && value.nodeIds === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["nodeIds"], message: "The nodes view requires nodeIds: name up to 50 nodes to read." })
  }
})
const diagnoseInput = idInput.extend({ runId: z.string().min(1).optional() }).strict()

const debugContextInput = z
  .object({
    workspaceId: ws,
    workflowId: z
      .string()
      .min(1)
      .optional()
      .describe("Inspect this workflow. Omitted when a runId is given: the run's own workflow is inspected then."),
    runId: z
      .string()
      .min(1)
      .optional()
      .describe("Inspect this run — alone, the workflow it belongs to is inspected; with a workflowId, the run must belong to that workflow. Omitted selects the latest failed run; the chosen policy is stated in runSelection."),
    nodeIds: z.array(z.string().min(1)).min(1).max(NODE_DETAIL_MAX_LIMIT).optional().describe("Extra nodes to detail beyond the failures, in priority order after them. Unknown ids are reported in missingNodeIds."),
    issueLimit: z.number().int().min(1).max(DEBUG_CONTEXT_MAX_ISSUE_LIMIT).optional().describe("Run-correlated diagnosis items inline (default 20, max 50). Totals always describe every issue; the rest arrive via nextReads."),
    errorBytes: z.number().int().min(1).max(DEBUG_CONTEXT_MAX_ERROR_BYTES).optional().describe("Error characters kept per evidence entry (default 2048, max 8192). Cut errors are marked errorTruncated with a runs_getNodeResult selector for more."),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.workflowId === undefined && value.runId === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["runId"],
        message: "Pass a workflowId, or a runId to debug the workflow that run belongs to.",
      })
    }
  })

const searchInput = z.object({
  workspaceId: ws,
  query: z.string().min(1).max(200).optional().describe("Case-insensitive substring match against the workflow NAME only. Never matches config values, so it cannot match a withheld secret."),
  collectionId: z.string().min(1).optional().describe("Narrow to one project. Omitted searches every workflow, including project-attached ones."),
  tags: z.array(z.string().min(1)).max(10).optional().describe("Every named tag must be present."),
  limit: z.number().int().min(1).max(WORKFLOW_SEARCH_MAX_LIMIT).optional().describe("Rows per page (default 20, max 100). Summaries carry counts, never graphs."),
  cursor: z.string().min(1).optional().describe("Continue a search. Bound to these filters and to the list revision; a stale cursor is rejected, so re-read without it."),
}).strict()

const searchNodesInput = z.object({
  workspaceId: ws,
  workflowId: z.string().min(1).optional().describe("One workflow, with neighbour/edge ids per match. Omit to search every workflow."),
  collectionId: z.string().min(1).optional().describe("Without workflowId: only this project's workflows."),
  query: z.string().min(1).max(200).optional().describe("Literal substring (never a regex) matched against nodeId, label, type, request method, URL path and extractor names. Bodies, headers, auth and values are never inspected."),
  ref: z.string().regex(REFERENCE_FILTER_RE, 'A reference by name: "variables.NAME", "env.NAME" or "secrets.NAME".').optional().describe('Nodes using this reference anywhere in config, scripts, mappings, extractors or assertions, e.g. "env.BASE_URL"; each match gives field and produces/consumes.'),
  nodeTypes: z.array(WorkflowNodeTypeSchema).max(10).optional().describe("Only consider these node types."),
  limit: z.number().int().min(1).max(NODE_SEARCH_MAX_LIMIT).optional().describe("Matches per page (default 20, max 100). totalMatched always describes every match."),
  cursor: z.string().min(1).optional().describe("Next page; send the same filters."),
}).strict().superRefine((value, context) => {
  if ((value.query === undefined || value.query.trim().length === 0) && value.ref === undefined && value.nodeTypes === undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["query"], message: "Give a query, ref, nodeTypes, or a combination: an unfiltered search is just the outline." })
  }
  if (value.workflowId !== undefined && value.collectionId !== undefined) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["collectionId"], message: "collectionId narrows a workspace-wide search; with workflowId, omit it." })
  }
})

const layoutInput = idInput.extend({
  type: CanvasLayoutSchema.optional().describe("Left out: the workflow's current layout, else the user's default."),
  chapters: z
    .array(
      z
        .object({
          name: z.string(),
          nodeIds: z.array(z.string().min(1)).min(1),
          color: GroupNodeDataSchema.shape.color,
        })
        .strict(),
    )
    .optional()
    .describe("Named groups of steps, with any type: map folds them, rows and line frame them. Listed steps move in, a chapter of the same name is reused, emptied frames are removed; map groups the other loose steps itself."),
}).strict()

const nodeSchemaOutput = z.object({
  type: WorkflowNodeTypeSchema,
  description: z.string(),
  config: z.record(z.string(), JsonValueSchema),
}).strict()

/**
 * One node type's config as JSON Schema, converted from the very zod member
 * `WorkflowNodeSchema` validates writes with — the same conversion (draft-7,
 * input side) the MCP SDK applies to tool schemas — so it cannot drift from
 * what a write accepts. Built once: the zod definitions are static.
 */
const NODE_CONFIG_SCHEMAS: ReadonlyMap<string, z.infer<typeof nodeSchemaOutput>> = new Map(
  WorkflowNodeSchema.options.map((member) => {
    // The dialect marker is noise to an agent reading one config shape.
    const config: Record<string, unknown> = { ...z.toJSONSchema(member.shape.config.unwrap(), { target: "draft-7", io: "input" }) }
    delete config["$schema"]
    const type = member.shape.type.value
    return [type, { type, description: member.description ?? "", config: config as Record<string, z.infer<typeof JsonValueSchema>> }]
  }),
)

export function registerWorkflowHandlers(router: IpcRouter, deps: HandlerDeps): void {
  const { workflows, workflowAnalysis, runs, environments } = deps
  const debugContext = new DebugContextService(workflows, runs, environments)

  router.register("workflows", "create", {
    input: createInput,
    output: WorkflowSchema,
    handle: async ({ workspaceId, ...input }, context) => {
      const created = await workflows.create(workspaceId, input, { source: writeSource(context) })
      if (workflows.pendingLayouts.markedAt(created.workflowId, created.rev)) context?.layoutPending?.()
      return created
    },
  })

  router.register("workflows", "get", {
    input: getInput,
    output: WorkflowGetViewSchema,
    handle: (i) => {
      const view = i.view ?? (i.nodeIds !== undefined ? "nodes" : "full")
      if (view === "outline") {
        return workflows.getOutline(i.workspaceId, i.workflowId, i.nodeLimit ?? WORKFLOW_OUTLINE_DEFAULT_LIMIT, i.nodeCursor)
      }
      if (view === "nodes") {
        // The refine above guarantees nodeIds for an explicit nodes view; the
        // implied view carries the caller's own nodeIds.
        const nodeIds = i.nodeIds ?? []
        if (nodeIds.length === 0) {
          throw new ValidationError("The nodes view requires nodeIds: name up to 50 nodes to read.")
        }
        return workflows.getNodesView(i.workspaceId, i.workflowId, nodeIds)
      }
      return workflows.get(i.workspaceId, i.workflowId)
    },
  })

  router.register("workflows", "nodeSchema", {
    input: z.object({ type: WorkflowNodeTypeSchema.describe("The node type whose config shape to return.") }).strict(),
    output: nodeSchemaOutput,
    handle: ({ type }) => {
      const schema = NODE_CONFIG_SCHEMAS.get(type)
      // Unreachable while WorkflowNodeTypeSchema and the node union agree; a
      // test pins that they do.
      if (schema === undefined) throw new Error(`no config schema for node type ${type}`)
      return schema
    },
  })

  router.register("workflows", "diagnose", {
    input: diagnoseInput,
    output: WorkflowDiagnosisSchema,
    handle: (i) => workflowAnalysis.diagnose(i.workspaceId, i.workflowId, i.runId),
  })

  router.register("workflows", "debugContext", {
    input: debugContextInput,
    output: WorkflowDebugContextSchema,
    handle: (i) => debugContext.debugContext({
      workspaceId: i.workspaceId,
      ...(i.workflowId !== undefined ? { workflowId: i.workflowId } : {}),
      ...(i.runId !== undefined ? { runId: i.runId } : {}),
      ...(i.nodeIds !== undefined ? { nodeIds: i.nodeIds } : {}),
      ...(i.issueLimit !== undefined ? { issueLimit: i.issueLimit } : {}),
      ...(i.errorBytes !== undefined ? { errorBytes: i.errorBytes } : {}),
    }),
  })

  router.register("workflows", "list", {
    input: z.object({ workspaceId: ws, includeAttached: z.boolean().optional() }).strict(),
    output: listResult(WorkflowSchema),
    handle: (i) => workflows.list(i.workspaceId, i.includeAttached),
  })

  router.register("workflows", "listItems", {
    input: z.object({ workspaceId: ws, includeAttached: z.boolean().optional() }).strict(),
    output: listResult(WorkflowListItemSchema),
    handle: (i) => workflows.listItems(i.workspaceId, i.includeAttached),
  })

  router.register("workflows", "search", {
    input: searchInput,
    output: WorkflowSearchPageSchema,
    handle: (i) => {
      const trimmed = i.query?.trim()
      const filters: WorkflowSummaryFilters = {
        ...(trimmed !== undefined && trimmed.length > 0 ? { query: trimmed } : {}),
        ...(i.collectionId !== undefined ? { collectionId: i.collectionId } : {}),
        ...(i.tags !== undefined && i.tags.length > 0 ? { tags: i.tags } : {}),
      }
      return workflows.search(i.workspaceId, filters, i.limit ?? WORKFLOW_SEARCH_DEFAULT_LIMIT, i.cursor)
    },
  })

  router.register("workflows", "searchNodes", {
    input: searchNodesInput,
    output: NodeSearchPageSchema,
    handle: (i) => workflows.searchNodes(
      i.workspaceId,
      i.workflowId !== undefined
        ? { workflowId: i.workflowId }
        : i.collectionId !== undefined ? { collectionId: i.collectionId } : {},
      {
        ...(i.query !== undefined ? { query: i.query } : {}),
        ...(i.ref !== undefined ? { ref: i.ref } : {}),
        ...(i.nodeTypes !== undefined ? { nodeTypes: i.nodeTypes } : {}),
        limit: i.limit ?? NODE_SEARCH_DEFAULT_LIMIT,
        ...(i.cursor !== undefined ? { cursor: i.cursor } : {}),
      },
    ),
  })

  router.register("workflows", "update", {
    input: updateInput,
    output: WorkflowSchema,
    handle: ({ workspaceId, workflowId, expectedRevision, ...patch }, context) => workflows.update(
      workspaceId,
      workflowId,
      patch,
      {
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        source: writeSource(context),
      },
    ),
  })

  router.register("workflows", "patch", {
    input: patchInput,
    output: WorkflowSchema,
    handle: async ({ workspaceId, workflowId, ...patch }, context) => {
      const written = await workflows.patch(workspaceId, workflowId, patch, writeSource(context))
      if (workflows.pendingLayouts.markedAt(workflowId, written.rev)) context?.layoutPending?.()
      return written
    },
  })

  router.register("workflows", "layout", {
    input: layoutInput,
    output: z.object({ workflow: WorkflowSchema, report: McpLayoutReportSchema }).strict(),
    handle: ({ workspaceId, workflowId, type, chapters }, context) => workflows.arrange(workspaceId, workflowId, {
      type,
      chapters,
      source: writeSource(context),
    }),
  })

  // Version history. The list is metadata only and on the MCP whitelist; the
  // content read and the restore are the renderer's (see core/mcp/tools.ts).
  router.register("workflows", "listRevisions", {
    input: idInput,
    output: z.array(WorkflowRevisionSummarySchema),
    handle: (i) => workflows.listRevisions(i.workspaceId, i.workflowId),
  })

  router.register("workflows", "getRevision", {
    input: idInput.extend({ revisionId: z.string().min(1) }).strict(),
    output: WorkflowRevisionSchema,
    handle: (i) => workflows.getRevision(i.workspaceId, i.workflowId, i.revisionId),
  })

  router.register("workflows", "restoreRevision", {
    input: idInput.extend({ revisionId: z.string().min(1), expectedRevision: RevisionSchema }).strict(),
    output: WorkflowSchema,
    handle: (i) => workflows.restoreRevision(i.workspaceId, i.workflowId, i.revisionId, i.expectedRevision),
  })

  router.register("workflows", "delete", {
    input: idInput,
    output: z.null(),
    handle: async (i) => {
      await workflows.delete(i.workspaceId, i.workflowId)
      return null
    },
  })

  const workflowIds = z.array(z.string().min(1))
  router.register("workflows", "reorder", {
    input: z
      .object({
        workspaceId: ws,
        workflowIds: workflowIds.min(1).describe("Workflows outside a project, in the order to list them. Workflows left out follow in their present order."),
      })
      .strict(),
    output: z.object({ workflowIds }).strict(),
    handle: async (i) => {
      const listed = (await workflows.listItems(i.workspaceId)).items.map((workflow) => workflow.workflowId)
      return { workflowIds: await deps.workspaces.reorder(i.workspaceId, "workflowOrder", i.workflowIds, listed) }
    },
  })

  router.register("workflows", "duplicate", {
    input: idInput,
    output: WorkflowSchema,
    handle: (i) => workflows.duplicate(i.workspaceId, i.workflowId),
  })

  router.register("workflows", "attachToCollection", {
    input: z
      .object({ workspaceId: ws, workflowId: z.string().min(1), collectionId: z.string().min(1).nullable() })
      .strict(),
    output: WorkflowSchema,
    handle: (i) => workflows.attachToCollection(i.workspaceId, i.workflowId, i.collectionId),
  })

  router.register("workflows", "moveToWorkspace", {
    input: z
      .object({
        workspaceId: ws,
        workflowId: z.string().min(1),
        targetWorkspaceId: ws.describe("Workspace to move the workflow into. Must differ from the current one."),
        targetCollectionId: z
          .string()
          .min(1)
          .nullable()
          .describe(
            "Project in the TARGET workspace to attach the workflow to, or null to leave it unassigned. A project in any other workspace is rejected.",
          ),
      })
      .strict(),
    output: WorkflowSchema,
    handle: (i) => workflows.moveToWorkspace(i.workspaceId, i.workflowId, i.targetWorkspaceId, i.targetCollectionId),
  })

  router.register("workflows", "setEnvironment", {
    input: z
      .object({ workspaceId: ws, workflowId: z.string().min(1), environmentId: z.string().min(1).nullable() })
      .strict(),
    output: WorkflowSchema,
    handle: (i) => workflows.setEnvironment(i.workspaceId, i.workflowId, i.environmentId),
  })
}
