import { z } from "zod"
import { CanvasLayoutSchema } from "./CanvasLayoutSchema"
import { RevisionSchema } from "./RevisionSchema"
import { WorkflowEdgeSchema } from "./WorkflowEdgeSchema"
import { WorkflowBrowserSettingsSchema } from "./WorkflowBrowserSettingsSchema"

const OutlineNodeSchema = z
  .object({
    nodeId: z.string().min(1),
    type: z.string().min(1),
    label: z.string().nullable(),
  })
  .strict()

/**
 * Bounded structural overview of a workflow: identity, revision, node
 * ids/types/labels and the full edge structure. Canvas positions and config
 * bodies are excluded, so an outline never carries per-node payload weight.
 * Always marked partial — it is a map for targeted reads, not the graph.
 */
export const WorkflowOutlineViewSchema = z
  .object({
    view: z.literal("outline"),
    partial: z.literal(true),
    workflowId: z.string().min(1),
    workspaceId: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable(),
    rev: RevisionSchema,
    collectionId: z.string().min(1).nullable(),
    canvasLayout: CanvasLayoutSchema.nullable(),
    layoutPending: z.boolean().describe("An agent edited the graph and it has not been arranged yet."),
    browser: WorkflowBrowserSettingsSchema.optional(),
    nodeCount: z.number().int().nonnegative(),
    edgeCount: z.number().int().nonnegative(),
    nodes: z.array(OutlineNodeSchema),
    edges: z.array(WorkflowEdgeSchema),
    omittedNodeCount: z
      .number()
      .int()
      .nonnegative()
      .describe("Nodes of the whole graph this page does not show, on any page: nodes.length + omittedNodeCount === nodeCount."),
    omittedEdgeCount: z
      .number()
      .int()
      .nonnegative()
      .describe("Edges of the whole graph this page does not show: edges.length + omittedEdgeCount === edgeCount."),
    nextNodeCursor: z.string().min(1).nullable(),
  })
  .strict()
