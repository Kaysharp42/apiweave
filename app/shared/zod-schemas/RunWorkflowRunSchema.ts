import { z } from "zod"
import { RunWorkflowStepSchema } from "./RunWorkflowStepSchema"

/** One displayed workflow run with its per-step timing bars, oldest first to match the marks. */
export const RunWorkflowRunSchema = z
  .object({
    runId: z.string().min(1),
    steps: z.array(RunWorkflowStepSchema),
  })
  .strict()
