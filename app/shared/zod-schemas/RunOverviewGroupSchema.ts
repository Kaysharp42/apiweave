import { z } from "zod"
import { ProjectRunSchema } from "./ProjectRunSchema"
import { RunOverviewMarkSchema } from "./RunOverviewMarkSchema"
import { RunOverviewWorkflowSchema } from "./RunOverviewWorkflowSchema"
import { TimestampSchema } from "./TimestampSchema"

/**
 * A project and its workflows in a run overview, or, with `projectId` null,
 * the workflows that are not in any project. Workflows come latest run first.
 */
export const RunOverviewGroupSchema = z
  .object({
    projectId: z.string().min(1).nullable(),
    /** The project's name; null for the workflows not in a project. */
    name: z.string().nullable(),
    /** The newest run of the project or any of its workflows. */
    lastRunAt: TimestampSchema.nullable(),
    /** The project's own runs, oldest first. Empty for the workflows not in a project. */
    marks: z.array(RunOverviewMarkSchema),
    /** The newest project run, with each workflow's status in run order. */
    latestProjectRun: ProjectRunSchema.nullable(),
    workflows: z.array(RunOverviewWorkflowSchema),
  })
  .strict()
