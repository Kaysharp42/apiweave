import type { z } from "zod"
import type { RunOverviewWorkflowSchema } from "../zod-schemas/RunOverviewWorkflowSchema"

export type RunOverviewWorkflow = z.infer<typeof RunOverviewWorkflowSchema>
