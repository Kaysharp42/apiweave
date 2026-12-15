import { z } from "zod"
import { RunOverviewGroupSchema } from "./RunOverviewGroupSchema"

/** A workspace's recent runs by project and workflow, latest run first: what the Home page shows. */
export const RunOverviewSchema = z
  .object({
    workspaceId: z.string().min(1),
    /** The environment the overview is filtered to; null when it covers every environment. */
    environmentId: z.string().min(1).nullable(),
    /** The environment with the most runs in the last 7 days, which an unfiltered request defaults to; null when none ran one. */
    defaultEnvironmentId: z.string().min(1).nullable(),
    /** How many marks each strip holds at most. */
    runsPerWorkflow: z.number().int().positive(),
    groups: z.array(RunOverviewGroupSchema),
  })
  .strict()
