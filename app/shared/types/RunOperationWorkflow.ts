import type { z } from "zod"
import type { RunOperationWorkflowSchema } from "../zod-schemas/RunOperationWorkflowSchema"

export type RunOperationWorkflow = z.infer<typeof RunOperationWorkflowSchema>
