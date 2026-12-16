import { z } from "zod"
import { RunOverviewMarkSchema } from "./RunOverviewMarkSchema"
import { RunWorkflowEditMarkerSchema } from "./RunWorkflowEditMarkerSchema"
import { RunWorkflowRunSchema } from "./RunWorkflowRunSchema"

/**
 * One workflow's on-demand detail for the expanded Home row: the same marks
 * as the overview workflow (oldest first, skipped marks included), per-step
 * timings for its displayed runs, and edit markers between adjacent runs whose
 * workflow revision changed.
 */
export const RunWorkflowDetailSchema = z
  .object({
    workspaceId: z.string().min(1),
    workflowId: z.string().min(1),
    name: z.string(),
    /** The environment the detail is filtered to; null when it covers every environment. */
    environmentId: z.string().min(1).nullable(),
    /** The environment with the most runs in the last 7 days, which an omitted environmentId defaults to. */
    defaultEnvironmentId: z.string().min(1).nullable(),
    /** How many marks the strip holds at most. */
    runsPerWorkflow: z.number().int().positive(),
    marks: z.array(RunOverviewMarkSchema),
    runs: z.array(RunWorkflowRunSchema),
    editMarkers: z.array(RunWorkflowEditMarkerSchema),
    /** Node id → the node's label in the workflow as it is now; a node deleted since a run, or one without a label, is absent. */
    nodeLabels: z.record(z.string(), z.string()),
  })
  .strict()
