import { z } from "zod"
import { CanvasLayoutSchema } from "./CanvasLayoutSchema"
import { JsonValueSchema } from "./JsonValueSchema"
import { RevisionSchema } from "./RevisionSchema"
import { TimestampSchema } from "./TimestampSchema"
import { WorkflowBrowserSettingsSchema } from "./WorkflowBrowserSettingsSchema"
import { WorkflowEdgeSchema } from "./WorkflowEdgeSchema"
import { WorkflowNodeSchema } from "./WorkflowNodeSchema"

export const WorkflowSchema = z
  .object({
    workflowId: z.string().min(1),
    workspaceId: z.string().min(1),
    name: z.string().min(1),
    description: z.string().nullable().optional(),
    nodes: z.array(WorkflowNodeSchema).default([]),
    edges: z.array(WorkflowEdgeSchema).default([]),
    variables: z.record(z.string(), JsonValueSchema).default({}),
    tags: z.array(z.string()).default([]),
    collectionId: z.string().nullable().optional(),
    selectedEnvironmentId: z.string().nullable().optional(),
    browser: WorkflowBrowserSettingsSchema.optional(),
    nodeTemplates: z.array(JsonValueSchema).default([]),
    /** The layout the workflow was last arranged with; null or absent when it never was. */
    canvasLayout: CanvasLayoutSchema.nullable().optional(),
    rev: RevisionSchema,
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .strict()
