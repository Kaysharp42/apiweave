import { z } from "zod"

const BlockedResponseTimeCheckSchema = z
  .object({
    nodeId: z.string().min(1),
    label: z.string().nullable(),
    reason: z.enum(["merge", "previous"]),
  })
  .strict()

export const ResponseTimeCheckResultSchema = z
  .object({
    workflowId: z.string().min(1),
    added: z.number().int().nonnegative(),
    already: z.number().int().nonnegative(),
    blocked: z.array(BlockedResponseTimeCheckSchema),
  })
  .strict()
