import type { z } from "zod"
import type { RunWorkflowRunSchema } from "../zod-schemas/RunWorkflowRunSchema"

export type RunWorkflowRun = z.infer<typeof RunWorkflowRunSchema>
