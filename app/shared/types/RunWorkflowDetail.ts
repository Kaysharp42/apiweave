import type { z } from "zod"
import type { RunWorkflowDetailSchema } from "../zod-schemas/RunWorkflowDetailSchema"

export type RunWorkflowDetail = z.infer<typeof RunWorkflowDetailSchema>
