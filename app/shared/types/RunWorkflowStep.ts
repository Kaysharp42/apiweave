import type { z } from "zod"
import type { RunWorkflowStepSchema } from "../zod-schemas/RunWorkflowStepSchema"

export type RunWorkflowStep = z.infer<typeof RunWorkflowStepSchema>
