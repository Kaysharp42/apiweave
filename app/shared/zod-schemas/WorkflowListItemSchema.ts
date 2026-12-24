import { z } from "zod"
import { RevisionSchema } from "./RevisionSchema"

/**
 * One row of the sidebar's workflow lists: identity, project, revision, node
 * count and the references a cross-workspace move warns about — never the
 * graph, so a list stays bounded independently of total graph size.
 */
export const WorkflowListItemSchema = z
  .object({
    workflowId: z.string().min(1),
    workspaceId: z.string().min(1),
    name: z.string(),
    description: z.string().nullable(),
    collectionId: z.string().nullable(),
    selectedEnvironmentId: z.string().nullable(),
    rev: RevisionSchema,
    /** Steps only: groups and notes are not counted. */
    nodeCount: z.number().int().nonnegative(),
    /** One entry per Call Workflow node that has a target; duplicates kept. */
    callTargetIds: z.array(z.string()),
  })
  .strict()
