import { z } from "zod"

/** A workflow that calls one API operation, and the HTTP request nodes that call it. */
export const RunOperationWorkflowSchema = z
  .object({
    workflowId: z.string().min(1),
    name: z.string(),
    nodeIds: z.array(z.string().min(1)).min(1),
  })
  .strict()
